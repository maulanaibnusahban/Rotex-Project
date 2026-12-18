import { createHash, randomUUID } from "node:crypto";
import { Prisma, type MovementType, type PrismaClient, type RotexTestResult } from "@prisma/client";
import type { RotexReading, RotexResult, RotexScope } from "./rotex-protocol";

type DeviceTopic = { deviceId: string; topic: string };
type RegistrationReader = Pick<PrismaClient, "rotexDevice">;
type Capture = { key: string; movement: MovementType; receivedAt: Date };

export async function registeredRotexDevice(db: RegistrationReader, { deviceId, topic }: DeviceTopic) {
  const device = await db.rotexDevice.findUnique({ where: { id: deviceId }, select: { isActive: true, topic: true } });
  return device?.isActive === true && device.topic === topic;
}

export function rotexCaptureKey(doctorId: string, scope: Pick<RotexScope, "patientId" | "sessionId">) {
  return createHash("sha256").update(JSON.stringify([doctorId, scope.patientId, scope.sessionId])).digest("hex");
}

export function rotexResultForPreview(row: RotexTestResult): RotexResult {
  return {
    id: row.id, arm: row.shoulderSide, mode: row.mode, target_angle: row.targetAngle, actual_angle: row.actualAngle,
    final_angle: row.finalAngle, result_id: row.resultId, receivedAt: row.receivedAt.toISOString(),
    session_id: row.firmwareSessionId, status: row.firmwareStatus, stop_reason: row.stopReason,
    speed_level: row.speedLevel, selected_speed_level: row.selectedSpeedLevel,
  };
}

function payloadHash(reading: RotexReading) {
  const angles = [reading.mode, reading.arm, reading.target_angle, reading.actual_angle, reading.final_angle];
  // Preserve conflict hashes for results from earlier firmware versions.
  const payload = reading.session_id ? [...angles, reading.session_id, reading.status, reading.stop_reason] : angles;
  if (reading.speed_level !== null || reading.selected_speed_level !== null) {
    payload.push(reading.speed_level, reading.selected_speed_level);
  }
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function uniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function recordRotexPublication(db: PrismaClient, device: DeviceTopic, reading: RotexReading, capture: Capture) {
  if (!await registeredRotexDevice(db, device)) return { kind: "unregistered" } as const;
  const { deviceId, topic } = device;
  const resultId = reading.result_id;
  const firmwareSessionId = reading.session_id;
  const data = {
    id: randomUUID(), deviceId, topic, resultId, captureKey: capture.key, movement: capture.movement, receivedAt: capture.receivedAt,
    mode: reading.mode, shoulderSide: reading.arm, targetAngle: reading.target_angle, actualAngle: reading.actual_angle, finalAngle: reading.final_angle,
    firmwareSessionId, firmwareStatus: reading.status, stopReason: reading.stop_reason,
    speedLevel: reading.speed_level, selectedSpeedLevel: reading.selected_speed_level,
  };
  let collision: unknown;
  try {
    const record = firmwareSessionId ? await db.$transaction(async tx => {
      // The first insert fixes the clinical context for every result in this device session.
      await tx.$executeRaw`
        INSERT INTO RotexFirmwareSession (deviceId, sessionId, captureKey)
        VALUES (${deviceId}, ${firmwareSessionId}, ${capture.key})
        ON DUPLICATE KEY UPDATE captureKey = captureKey
      `;
      const session = await tx.rotexFirmwareSession.findUniqueOrThrow({
        where: { deviceId_sessionId: { deviceId, sessionId: firmwareSessionId } }, select: { captureKey: true },
      });
      if (session.captureKey !== capture.key) return null;
      return tx.rotexTestResult.create({ data });
    }) : await db.rotexTestResult.create({ data });
    if (record) return { kind: "created", record } as const;
  } catch (error) {
    if (!resultId || !uniqueViolation(error)) throw error;
    collision = error;
  }
  const original = resultId && await db.rotexTestResult.findUnique({ where: { deviceId_resultId: { deviceId, resultId } } });
  if (!original) {
    if (collision) throw collision;
    return { kind: "other-session" } as const;
  }
  const incomingHash = payloadHash(reading);
  if (payloadHash(rotexResultForPreview(original)) === incomingHash) return { kind: "identical", record: original } as const;
  try {
    await db.rotexResultConflict.create({ data: { originalId: original.id, payloadHash: incomingHash } });
  } catch (error) {
    if (!uniqueViolation(error)) throw error;
  }
  return { kind: "conflict" } as const;
}

export async function attachRotexResults(tx: Prisma.TransactionClient, resultIds: string[], sessionId: string, captureKey: string) {
  const where = { id: { in: resultIds }, captureKey, device: { isActive: true } };
  await tx.rotexTestResult.updateMany({ where: { ...where, sessionId: null }, data: { sessionId } });
  return await tx.rotexTestResult.count({ where: { ...where, sessionId } }) === resultIds.length;
}
