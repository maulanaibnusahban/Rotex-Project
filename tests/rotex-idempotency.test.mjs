import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import test from "node:test";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@prisma/client";
import { parseRotexReading } from "../src/features/rehab/rotex-protocol.ts";
import { attachRotexResults, recordRotexPublication, rotexCaptureKey } from "../src/features/rehab/rotex-storage.ts";

const testDatabaseUrl = process.env.ROTEX_TEST_DATABASE_URL;
const passive = { arm: "LEFT", target_angle: 90, actual_angle: 89.1 };
const active = { mode: "ACTIVE", arm: "LEFT", target_angle: null, actual_angle: 89.1, final_angle: 65.7 };
const wireId = () => randomUUID().replaceAll("-", "");
const decode = payload => {
  const reading = parseRotexReading(Buffer.from(JSON.stringify(payload)));
  assert(reading);
  return reading;
};

async function importProgress() {
  // Resolve only first-party imports normally handled by the Next.js bundler.
  const hook = `
    let src;
    export function initialize({ root }) { src = root + "src/"; }
    export function resolve(specifier, context, nextResolve) {
      if (context.parentURL?.startsWith(src)) {
        if (specifier.startsWith("@/src/")) specifier = src + specifier.slice(6) + ".ts";
        else if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\\.[^/]+$/.test(specifier)) specifier += ".ts";
        else if (specifier === "next/navigation" || specifier === "next/headers") specifier += ".js";
      }
      return nextResolve(specifier, context);
    }
  `;
  register("data:text/javascript," + encodeURIComponent(hook), {
    parentURL: import.meta.url, data: { root: new URL("../", import.meta.url).href },
  });
  return import("../src/features/rehab/progress-data.ts");
}

test("ROTEX persists firmware results idempotently in MySQL or MariaDB", { skip: !testDatabaseUrl && "Set ROTEX_TEST_DATABASE_URL to a migrated local test database." }, async t => {
  const url = new URL(testDatabaseUrl);
  assert.equal(url.protocol, "mysql:");
  assert(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
  assert.match(url.pathname, /^\/rotex_(verify|test)_[a-z0-9_]+$/);
  url.searchParams.set("timezone", "+00:00");
  const db = new PrismaClient({ adapter: new PrismaMariaDb(url.toString()), errorFormat: "minimal" });
  t.after(() => db.$disconnect());

  const run = wireId();
  const receivedAt = new Date();
  const fixture = await db.$transaction(async tx => {
    const createUser = (role, name, profile) => tx.user.create({ data: {
      name, role, isActive: false, email: name + "-" + run + "@example.invalid", passwordHash: "disabled-fixture", ...profile,
    } });
    const doctor = await createUser("DOCTOR", "doctor", { doctorProfile: { create: {} } });
    const first = await createUser("PATIENT", "first", { patientProfile: { create: {} } });
    const second = await createUser("PATIENT", "second", { patientProfile: { create: {} } });
    const session = patient => tx.therapySession.create({ data: {
      patientId: patient.id, doctorId: doctor.id, therapyAt: receivedAt, status: "FINALIZED", finalizedAt: receivedAt,
    } });
    const oldSession = await session(first);
    const otherSession = await session(second);
    const devices = ["rotex-a-" + run, "rotex-b-" + run].map(deviceId => ({ deviceId, topic: "rotex/" + deviceId + "/result" }));
    await tx.rotexDevice.createMany({ data: devices.map(({ deviceId, topic }) => ({ id: deviceId, topic })) });
    return { doctor, first, second, oldSession, otherSession, devices };
  });
  const { doctor, first, second, oldSession, otherSession, devices: [device, otherDevice] } = fixture;
  try {
    const capture = { key: rotexCaptureKey(doctor.id, { patientId: first.id, sessionId: oldSession.id }), movement: "FLEXION", receivedAt };
    const otherCapture = { ...capture, key: rotexCaptureKey(doctor.id, { patientId: second.id, sessionId: otherSession.id }) };
    const record = (reading, context = capture, source = device) => recordRotexPublication(db, source, reading, context);
    const attach = (id, session, context) => db.$transaction(tx => attachRotexResults(tx, [id], session.id, context.key));
    const passiveReading = decode({ ...passive, result_id: wireId() });
    const activeReading = decode({ ...active, result_id: wireId() });
    let passiveId;

    for (const reading of [passiveReading, activeReading]) {
      await t.test(reading.mode + " inserts once and accepts ten identical resends", async () => {
        const result = await record(reading);
        assert.equal(result.kind, "created");
        if (reading.mode === "PASSIVE") passiveId = result.record.id;
        for (let count = 0; count < 10; count++) {
          const resend = await record(reading);
          assert.equal(resend.kind, "identical");
          assert.equal(resend.record.id, result.record.id);
          assert.equal(resend.record.receivedAt.toISOString(), receivedAt.toISOString());
        }
        assert.equal(await db.rotexTestResult.count({ where: { deviceId: device.deviceId, resultId: reading.result_id } }), 1);
        assert.equal(result.record.targetAngle, reading.target_angle);
        assert.equal(result.record.finalAngle, reading.final_angle);
        assert.equal(result.record.speedLevel, null);
        assert.equal(result.record.selectedSpeedLevel, null);
        assert(await attach(result.record.id, oldSession, capture));
      });
    }

    await t.test("identical angles with different IDs and the same ID on different devices are distinct", async () => {
      const fresh = await record({ ...passiveReading, result_id: wireId() });
      const differentDevice = await record(passiveReading, capture, otherDevice);
      assert.equal(fresh.kind, "created");
      assert.equal(differentDevice.kind, "created");
      assert.notEqual(fresh.record.id, passiveId);
      assert.notEqual(differentDevice.record.id, passiveId);
    });

    await t.test("concurrent inserts of one result ID have a single winner", async () => {
      const reading = { ...activeReading, result_id: wireId() };
      const concurrent = await Promise.all(Array.from({ length: 16 }, () => record(reading)));
      assert.equal(concurrent.filter(item => item.kind === "created").length, 1);
      assert.equal(concurrent.filter(item => item.kind === "identical").length, 15);
      assert.equal(new Set(concurrent.map(item => item.record.id)).size, 1);
      assert.equal(await db.rotexTestResult.count({ where: { deviceId: device.deviceId, resultId: reading.result_id } }), 1);
    });

    await t.test("resending after a patient switch preserves the original scope even before confirmation", async () => {
      const resend = await record(passiveReading, otherCapture);
      assert.equal(resend.kind, "identical");
      assert.equal(resend.record.sessionId, oldSession.id);
      assert.equal(await attach(passiveId, otherSession, otherCapture), false);
      assert(await attach(passiveId, oldSession, capture));
      const pendingReading = { ...activeReading, result_id: wireId() };
      const pending = await record(pendingReading);
      const moved = await record(pendingReading, otherCapture);
      assert.equal(moved.record.id, pending.record.id);
      assert.equal(moved.record.captureKey, capture.key);
      assert.equal(await attach(pending.record.id, otherSession, otherCapture), false);
      assert.equal((await db.rotexTestResult.findUniqueOrThrow({ where: { id: pending.record.id } })).sessionId, null);
    });

    await t.test("a conflicting payload is recorded once and preserves the original values", async () => {
      for (const conflict of await Promise.all(Array.from({ length: 5 }, () => record({ ...passiveReading, actual_angle: 88 })))) {
        assert.equal(conflict.kind, "conflict");
      }
      assert.equal(await db.rotexResultConflict.count({ where: { originalId: passiveId } }), 1);
      const original = await db.rotexTestResult.findUniqueOrThrow({ where: { id: passiveId } });
      assert.equal(original.actualAngle, 89.1);
      assert.equal(original.sessionId, oldSession.id);
    });

    await t.test("registration rejects the wrong topic and missing or inactive devices", async () => {
      assert.equal((await record(activeReading, capture, { ...device, topic: otherDevice.topic })).kind, "unregistered");
      assert.equal((await record(activeReading, capture, { ...device, deviceId: "unregistered-" + run })).kind, "unregistered");
      await db.rotexDevice.update({ where: { id: otherDevice.deviceId }, data: { isActive: false } });
      assert.equal((await record(activeReading, capture, otherDevice)).kind, "unregistered");
    });

    await t.test("legacy results retain the PASSIVE interpretation without assigning a firmware ID", async () => {
      const olderReading = decode(passive);
      const older = await record(olderReading);
      const another = await record(olderReading);
      assert.equal(older.kind, "created");
      assert.equal(another.kind, "created");
      assert.notEqual(older.record.id, another.record.id);
      assert.equal(older.record.resultId, null);
      assert.equal(older.record.mode, "PASSIVE");
      assert(await attach(older.record.id, oldSession, capture));
    });

    await t.test("failed database transactions leave the original result pending", async () => {
      const pending = await record({ ...activeReading, result_id: wireId() });
      await assert.rejects(attach(pending.record.id, { id: randomUUID() }, capture), error => error.code === "P2003");
      await assert.rejects(db.$transaction(async tx => {
        assert(await attachRotexResults(tx, [pending.record.id], oldSession.id, capture.key));
        throw new Error("rollback verification");
      }), /rollback verification/);
      const row = await db.rotexTestResult.findUniqueOrThrow({ where: { id: pending.record.id } });
      assert.equal(row.sessionId, null);
      assert.equal(row.actualAngle, activeReading.actual_angle);
    });

    await t.test("history counts and progress series include each associated result once", async () => {
      const { finalJournalSelect, groupRom } = await importProgress();
      const saved = await db.therapySession.findUniqueOrThrow({
        where: { id: oldSession.id }, select: { ...finalJournalSelect, _count: { select: { rotexResults: true } } },
      });
      assert.equal(saved._count.rotexResults, 3);
      const points = groupRom([saved], {}, "PATIENT").flatMap(series => series.points);
      assert.equal(points.length, 3);
      assert.equal(new Set(points.map(point => point.id)).size, 3);
      assert.equal(groupRom([saved], { mode: "ACTIVE" }, "PATIENT")[0].points.length, 1);
      assert.equal(groupRom([saved], { mode: "PASSIVE" }, "PATIENT")[0].points.length, 2);
    });

    await t.test("V18.5 stores distinct partial and completed results in the first clinical context", async () => {
      const sessionId = "test-" + wireId();
      const paused = decode({
        ...passive, mode: "PASSIVE", result_id: wireId(), session_id: sessionId,
        status: "PAUSED", stop_reason: "USER_PAUSE", actual_angle: 35.1,
      });
      const completed = { ...paused, result_id: wireId(), status: "COMPLETED", stop_reason: "USER_STOP", actual_angle: 52.3 };
      const first = await record(paused);
      assert.equal(first.kind, "created");
      assert.equal((await record(completed, otherCapture)).kind, "other-session");
      const results = await Promise.all(Array.from({ length: 11 }, () => record(completed)));
      assert.equal(results.filter(item => item.kind === "created").length, 1);
      assert.equal(results.filter(item => item.kind === "identical").length, 10);
      assert.equal(new Set(results.map(item => item.record.id)).size, 1);

      const rows = await db.rotexTestResult.findMany({ where: { deviceId: device.deviceId, firmwareSessionId: sessionId } });
      assert.equal(rows.length, 2);
      assert.equal(rows.find(row => row.firmwareStatus === "PAUSED").actualAngle, 35.1);
      assert.equal(rows.find(row => row.firmwareStatus === "COMPLETED").stopReason, "USER_STOP");
      assert.equal((await record({ ...paused, status: "COMPLETED" })).kind, "conflict");
      assert.equal((await record({ ...paused, stop_reason: "NEW_REASON" })).kind, "conflict");
      assert.equal(await db.rotexResultConflict.count({ where: { originalId: first.record.id } }), 2);
      assert.equal((await record(paused, otherCapture)).record.id, first.record.id);
      const ids = rows.map(row => row.id);
      assert.equal(await db.$transaction(tx => attachRotexResults(tx, ids, otherSession.id, otherCapture.key)), false);
      assert(await db.$transaction(tx => attachRotexResults(tx, ids, oldSession.id, capture.key)));
    });

    await t.test("V18.5 concurrent first results for one device session choose one capture", async () => {
      const reading = decode({ ...active, result_id: wireId(), session_id: "test-" + wireId(), status: "PAUSED" });
      const results = await Promise.all([
        record(reading), record({ ...reading, result_id: wireId() }, otherCapture),
      ]);
      assert.deepEqual(results.map(item => item.kind).sort(), ["created", "other-session"]);
      assert.equal(await db.rotexTestResult.count({ where: { deviceId: device.deviceId, firmwareSessionId: reading.session_id } }), 1);
    });

    await t.test("V18.6 preserves applied and selected levels across pause, completion and resend", async () => {
      const paused = decode({
        ...passive, mode: "PASSIVE", result_id: wireId(), session_id: wireId(), status: "PAUSED", stop_reason: "MANUAL_STOP",
        actual_angle: 31.2, speed_level: 2, selected_speed_level: 4,
      });
      const completed = { ...paused, result_id: wireId(), status: "COMPLETED", stop_reason: null, speed_level: 4 };
      const first = await record(paused);
      assert.equal(first.kind, "created");
      assert.equal((await record(completed, otherCapture)).kind, "other-session");
      const last = await record(completed, { ...capture, receivedAt: new Date(receivedAt.getTime() + 1000) });
      assert.equal(last.kind, "created");
      for (const reading of [paused, completed]) {
        const resends = await Promise.all(Array.from({ length: 10 }, () => record(reading)));
        assert(resends.every(item => item.kind === "identical"));
      }
      assert.equal((await record({ ...paused, speed_level: 1 })).kind, "conflict");
      assert.equal((await record({ ...paused, selected_speed_level: 5 })).kind, "conflict");
      assert.equal(await db.rotexResultConflict.count({ where: { originalId: first.record.id } }), 2);
      const results = await db.rotexTestResult.findMany({
        where: { deviceId: device.deviceId, firmwareSessionId: paused.session_id }, orderBy: { receivedAt: "asc" },
        select: { firmwareStatus: true, speedLevel: true, selectedSpeedLevel: true },
      });
      assert.deepEqual(results, [
        { firmwareStatus: "PAUSED", speedLevel: 2, selectedSpeedLevel: 4 },
        { firmwareStatus: "COMPLETED", speedLevel: 4, selectedSpeedLevel: 4 },
      ]);
      const ids = [first.record.id, last.record.id];
      assert(await db.$transaction(tx => attachRotexResults(tx, ids, oldSession.id, capture.key)));
    });
  } finally {
    const deviceIds = [device.deviceId, otherDevice.deviceId];
    const userIds = [doctor.id, first.id, second.id];
    await db.$transaction([
      db.rotexResultConflict.deleteMany({ where: { original: { deviceId: { in: deviceIds } } } }),
      db.rotexTestResult.deleteMany({ where: { deviceId: { in: deviceIds } } }),
      db.rotexFirmwareSession.deleteMany({ where: { deviceId: { in: deviceIds } } }),
      db.rotexDevice.deleteMany({ where: { id: { in: deviceIds } } }),
      db.therapySession.deleteMany({ where: { id: { in: [oldSession.id, otherSession.id] } } }),
      db.patientProfile.deleteMany({ where: { userId: { in: [first.id, second.id] } } }),
      db.doctorProfile.deleteMany({ where: { userId: doctor.id } }),
      db.user.deleteMany({ where: { id: { in: userIds } } }),
    ]);
  }
});
