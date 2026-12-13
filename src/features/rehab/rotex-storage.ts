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
  };
}

function payloadHash(reading: RotexReading) {
  return createHash("sha256").update(JSON.stringify([
    reading.mode, reading.arm, reading.target_angle, reading.actual_angle, reading.final_angle,
  ])).digest("hex");
}

function uniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function recordRotexPublication(db: PrismaClient, device: DeviceTopic, reading: RotexReading, capture: Capture) {
  if (!await registeredRotexDevice(db, device)) return { kind: "unregistered" } as const;
  const { deviceId, topic } = device;
  const resultId = reading.result_id;
  try {
    const record = await db.rotexTestResult.create({ data: {
      id: randomUUID(), deviceId, topic, resultId, captureKey: capture.key, movement: capture.movement, receivedAt: capture.receivedAt,
      mode: reading.mode, shoulderSide: reading.arm, targetAngle: reading.target_angle, actualAngle: reading.actual_angle, finalAngle: reading.final_angle,
    } });
    return { kind: "created", record } as const;
  } catch (error) {
    if (!resultId || !uniqueViolation(error)) throw error;
    const record = await db.rotexTestResult.findUnique({ where: { deviceId_resultId: { deviceId, resultId } } });
    if (!record) throw error;
    const incomingHash = payloadHash(reading);
    if (payloadHash(rotexResultForPreview(record)) === incomingHash) return { kind: "identical", record } as const;
    try {
      await db.rotexResultConflict.create({ data: { originalId: record.id, payloadHash: incomingHash } });
    } catch (conflictError) {
      if (!uniqueViolation(conflictError)) throw conflictError;
    }
    return { kind: "conflict" } as const;
  }
}

export async function attachRotexResults(tx: Prisma.TransactionClient, resultIds: string[], sessionId: string, captureKey: string) {
  const where = { id: { in: resultIds }, captureKey, device: { isActive: true } };
  await tx.rotexTestResult.updateMany({ where: { ...where, sessionId: null }, data: { sessionId } });
  return await tx.rotexTestResult.count({ where: { ...where, sessionId } }) === resultIds.length;
}
