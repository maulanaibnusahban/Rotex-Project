import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { isRotexPublication, parseRotexReading, rotexDeviceId, rotexRequestSchema, sealRotexReceipt, verifyRotexReceipt } from "../src/features/rehab/rotex-protocol.ts";

const sample = { arm: "RIGHT", target_angle: 90, actual_angle: 89.1 };
const sampleId = "a1b2c3d4e5f67890123456789abcdef0";
const legacy = { ...sample, mode: "PASSIVE", result_id: null, final_angle: null };
const parse = value => parseRotexReading(Buffer.from(value));

test("ROTEX supports legacy PASSIVE packets and normalizes V18.1 PASSIVE IDs", () => {
  assert.deepEqual(parse(JSON.stringify(sample)), legacy);
  assert.deepEqual(parse('{"actual_angle":180,"arm":"LEFT","target_angle":0}'), { ...legacy, arm: "LEFT", target_angle: 0, actual_angle: 180 });
  assert.deepEqual(parse(JSON.stringify({ ...sample, result_id: sampleId.toUpperCase() })), { ...legacy, result_id: sampleId });
  assert.deepEqual(parse(JSON.stringify({ ...sample, mode: "PASSIVE", result_id: sampleId, final_angle: null })), { ...legacy, result_id: sampleId });
});

test("ROTEX distinguishes missing, null and zero ACTIVE target values", () => {
  const active = { mode: "ACTIVE", arm: "LEFT", actual_angle: 89.1, final_angle: 65.7, result_id: sampleId };
  assert.deepEqual(parse(JSON.stringify(active)), { ...active, target_angle: null });
  assert.deepEqual(parse(JSON.stringify({ ...active, target_angle: null })), { ...active, target_angle: null });
  assert.deepEqual(parse(JSON.stringify({ ...active, target_angle: 0 })), { ...active, target_angle: 0 });
});

test("ROTEX rejects ambiguous or out-of-range wire results", () => {
  for (const payload of [
    '{"arm":"RIGHT","target_angle":90}',
    '{"arm":"right","target_angle":90,"actual_angle":89.1}',
    '{"arm":"RIGHT","target_angle":"90","actual_angle":89.1}',
    '{"arm":"RIGHT","target_angle":-0.01,"actual_angle":90}',
    '{"arm":"RIGHT","target_angle":90,"actual_angle":180.01}',
    '{"arm":"RIGHT","target_angle":90,"actual_angle":1e309}',
    '{"arm":"RIGHT","target_angle":90,"actual_angle":90,"movement":"FLEXION"}',
    '{"arm":"LEFT","\\u0061rm":"RIGHT","target_angle":90,"actual_angle":90}',
    "[]", "null", "[", " ".repeat(513) + JSON.stringify(sample),
  ]) assert.equal(parse(payload), null, payload);
  const active = { ...sample, mode: "ACTIVE", result_id: sampleId, final_angle: 85 };
  for (const payload of [
    { ...sample, result_id: "wrong" }, { ...sample, result_id: sampleId + "0" },
    { ...sample, result_id: null }, { ...sample, mode: "PASSIVE" },
    { ...sample, mode: "PASSIVE", target_angle: null, result_id: sampleId },
    { ...sample, result_id: sampleId, final_angle: 80 },
    { ...active, mode: "OTHER" }, { ...active, result_id: undefined }, { ...active, final_angle: undefined },
    { ...active, final_angle: null }, { ...active, final_angle: 100 }, { ...active, actual_angle: "89.1" },
  ]) assert.equal(parse(JSON.stringify(payload)), null, JSON.stringify(payload));
  assert.equal(parseRotexReading(Buffer.from([0xff])), null);
});

test("ROTEX processes identified QoS 1 repeats and rejects retained, QoS 0 and legacy DUP packets", () => {
  const packet = { qos: 1, retain: false, dup: false };
  assert.equal(isRotexPublication(packet, null), true);
  assert.equal(isRotexPublication({ ...packet, dup: true }, null), false);
  assert.equal(isRotexPublication({ ...packet, dup: true }, sampleId), true);
  assert.equal(isRotexPublication({ ...packet, retain: true }, sampleId), false);
  assert.equal(isRotexPublication({ ...packet, qos: 0 }, sampleId), false);
  assert.equal(rotexDeviceId("rotex/rotex-001/result"), "rotex-001");
  for (const topic of ["rotex/+/result", "rotex/rotex-001/ack", "rotex/ROTEX-001/result", "other/rotex-001/result"]) {
    assert.equal(rotexDeviceId(topic), null);
  }
});

test("ROTEX receipts are bound to the doctor, patient, session, draft version and age", () => {
  const secret = randomBytes(32).toString("hex");
  const doctorId = randomUUID();
  const now = Date.now();
  const time = new Date(now).toISOString();
  const scope = { patientId: randomUUID(), sessionId: randomUUID(), stamp: time };
  const receipt = { result: { ...legacy, id: randomUUID(), receivedAt: time }, movement: "ABDUCTION", topic: "rotex/rotex-001/result" };
  const token = sealRotexReceipt(receipt, secret, doctorId, scope);
  const verify = (overrides = {}, user = doctorId, checkedAt = now) => verifyRotexReceipt(token, secret, user, { ...scope, ...overrides }, checkedAt);
  assert.deepEqual(verify(), receipt);
  assert.equal(Buffer.from(token.split(".")[0], "base64url").toString("utf8").includes(scope.patientId), false);
  assert.equal(verify({ patientId: randomUUID() }), null);
  assert.equal(verify({ sessionId: randomUUID() }), null);
  assert.equal(verify({ stamp: "" }), null);
  assert.equal(verify({}, randomUUID()), null);
  assert.equal(verify({}, doctorId, now + 30 * 60_000 + 1), null);
  assert.equal(verifyRotexReceipt("A" + token.slice(1), secret, doctorId, scope, now), null);
  const relabeled = Buffer.from(JSON.stringify({ ...receipt, movement: "FLEXION" })).toString("base64url") + "." + token.split(".")[1];
  assert.equal(verifyRotexReceipt(relabeled, secret, doctorId, scope, now), null);
  assert.equal(rotexRequestSchema.safeParse(scope).success, false);
  assert.equal(rotexRequestSchema.safeParse({ ...scope, movement: receipt.movement }).success, true);
  const oldReceipt = { ...receipt, result: { ...sample, id: receipt.result.id, receivedAt: time } };
  assert.deepEqual(verifyRotexReceipt(sealRotexReceipt(oldReceipt, secret, doctorId, scope), secret, doctorId, scope), receipt);
  const recovered = { ...receipt, issuedAt: time, result: { ...receipt.result, receivedAt: new Date(now - 3_600_000).toISOString() } };
  assert.deepEqual(verifyRotexReceipt(sealRotexReceipt(recovered, secret, doctorId, scope), secret, doctorId, scope), recovered);
});
