import { createHmac, timingSafeEqual } from "node:crypto";
import { MovementType, RotexResultStatus, TherapyMode } from "@prisma/client";
import { z } from "zod";

const angle = z.number().min(0).max(180);
const speedLevel = z.number().int().min(1).max(6);
const resultId = z.string().regex(/^[a-f0-9]{32}$/i).transform(value => value.toLowerCase());
const controlCharacters = /[\p{Cc}\p{Cs}]/u;
const firmwareSessionId = z.string().min(1).max(128)
  .refine(value => value === value.trim() && !controlCharacters.test(value));
const stopReason = z.string().trim().max(128).refine(reason => !controlCharacters.test(reason))
  .transform(reason => reason || null);
const measurement = { arm: z.enum(["LEFT", "RIGHT"]), actual_angle: angle };
const legacy = z.strictObject({ ...measurement, target_angle: angle });
const passive = legacy.extend({ mode: z.literal(TherapyMode.PASSIVE).optional(), final_angle: z.null().optional(), result_id: resultId });
const active = z.strictObject({
  ...measurement, mode: z.literal(TherapyMode.ACTIVE), target_angle: angle.nullable().optional(), final_angle: angle, result_id: resultId,
}).refine(reading => reading.final_angle <= reading.actual_angle);
const sessionReading = z.strictObject({
  ...measurement, mode: z.enum(TherapyMode), result_id: resultId, session_id: firmwareSessionId,
  status: z.enum(RotexResultStatus), stop_reason: stopReason.nullish(),
  target_angle: angle.nullish(), final_angle: angle.nullish(),
});
const v185 = sessionReading.refine(reading => {
  if (reading.mode === TherapyMode.PASSIVE) return reading.target_angle != null;
  return reading.final_angle == null || reading.final_angle <= reading.actual_angle;
});
const v186 = sessionReading.extend({
  mode: z.literal(TherapyMode.PASSIVE), target_angle: angle,
  speed_level: speedLevel, selected_speed_level: speedLevel,
});
const wireReading = z.union([v186, v185, legacy, passive, active]);
const readingSchema = z.strictObject({
  ...measurement, mode: z.enum(TherapyMode), target_angle: angle.nullable(), final_angle: angle.nullable(), result_id: resultId.nullable(),
  session_id: firmwareSessionId.nullable().default(null), status: z.enum(RotexResultStatus).nullable().default(null),
  stop_reason: stopReason.nullable().default(null),
  speed_level: speedLevel.nullable().default(null), selected_speed_level: speedLevel.nullable().default(null),
});
const topicPattern = /^rotex\/([a-z0-9][a-z0-9-]{0,63})\/result$/;
const topicSchema = z.string().regex(topicPattern);
export const rotexBatchLimit = 12;

export const rotexScopeSchema = z.strictObject({
  patientId: z.uuid(),
  sessionId: z.uuid(),
  stamp: z.union([z.literal(""), z.iso.datetime()]),
});
export const rotexRequestSchema = rotexScopeSchema.extend({
  movement: z.enum(MovementType), seenResultIds: z.array(z.uuid()).max(64).default([]),
  remainingResults: z.number().int().min(1).max(rotexBatchLimit).default(rotexBatchLimit),
});

const timestamps = { id: z.uuid(), receivedAt: z.iso.datetime() };
const resultSchema = readingSchema.extend(timestamps);
const legacyReceiptResult = legacy.extend(timestamps).transform(reading => ({
  ...reading, mode: TherapyMode.PASSIVE, final_angle: null, result_id: null, session_id: null, status: null, stop_reason: null,
  speed_level: null, selected_speed_level: null,
}));
const receiptSchema = z.strictObject({
  topic: topicSchema,
  movement: z.enum(MovementType),
  issuedAt: z.iso.datetime().optional(),
  result: z.union([resultSchema, legacyReceiptResult]),
});

export type RotexReading = z.infer<typeof readingSchema>;
export type RotexResult = z.infer<typeof resultSchema>;
export type RotexScope = z.infer<typeof rotexScopeSchema>;
type RotexReceipt = z.infer<typeof receiptSchema>;
export type RotexReceiveEvent =
  | { type: "connecting" | "ready" | "reconnecting" | "invalid" | "duplicate" | "conflict" | "other-session" }
  | { type: "error"; message: string }
  | { type: "result"; movement: MovementType; result: RotexResult; receipt: string };

export const rotexWaitMs = 120_000;
export const rotexReceiptLength = 2048;
const receiptLifetimeMs = 30 * 60_000;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function parseRotexReading(bytes: Uint8Array): RotexReading | null {
  if (bytes.length > 1024) return null;
  try {
    const text = utf8.decode(bytes);
    const result = wireReading.safeParse(JSON.parse(text));
    if (!result.success) return null;
    // JSON.parse collapses repeated keys. Count property tokens in the valid wire JSON.
    const fields = [...text.matchAll(/"(?:[^"\\]|\\[\s\S])*"\s*(:)?/g)].filter(([, colon]) => colon);
    if (fields.length !== Object.keys(result.data).length) return null;
    const reading = result.data;
    return {
      arm: reading.arm, actual_angle: reading.actual_angle, target_angle: reading.target_angle ?? null,
      mode: "mode" in reading ? reading.mode ?? TherapyMode.PASSIVE : TherapyMode.PASSIVE,
      final_angle: "final_angle" in reading ? reading.final_angle ?? null : null,
      result_id: "result_id" in reading ? reading.result_id : null,
      session_id: "session_id" in reading ? reading.session_id : null,
      status: "status" in reading ? reading.status : null,
      stop_reason: "stop_reason" in reading ? reading.stop_reason ?? null : null,
      speed_level: "speed_level" in reading ? reading.speed_level : null,
      selected_speed_level: "selected_speed_level" in reading ? reading.selected_speed_level : null,
    };
  } catch {
    return null;
  }
}

export function isRotexPublication(packet: { retain: boolean; dup: boolean; qos: number }, resultId: string | null) {
  return packet.qos === 1 && !packet.retain && (!packet.dup || resultId !== null);
}

export function rotexDeviceId(topic: string) {
  return topicPattern.exec(topic)?.[1] ?? null;
}

export function getRotexConfig() {
  const url = URL.parse(process.env.ROTEX_MQTT_URL ?? "");
  const topic = topicSchema.safeParse(process.env.ROTEX_MQTT_TOPIC);
  const username = process.env.ROTEX_MQTT_USERNAME || undefined;
  const password = process.env.ROTEX_MQTT_PASSWORD || undefined;
  const receiptSecret = process.env.ROTEX_RECEIPT_SECRET;
  if (!url || url.protocol !== "wss:" || url.username || url.password || url.hash || !topic.success ||
    !receiptSecret || !/^[a-f0-9]{64}$/i.test(receiptSecret) || (password && !username)) return null;
  const deviceId = rotexDeviceId(topic.data);
  if (!deviceId) return null;
  return { url: url.href, topic: topic.data, deviceId, username, password, receiptSecret };
}

function signature(content: string, secret: string, doctorId: string, scope: RotexScope) {
  const context = JSON.stringify([doctorId, scope.patientId, scope.sessionId, scope.stamp]);
  return createHmac("sha256", Buffer.from(secret, "hex")).update(content).update(".").update(context).digest();
}

export function sealRotexReceipt(receipt: RotexReceipt, secret: string, doctorId: string, scope: RotexScope) {
  const content = Buffer.from(JSON.stringify(receipt)).toString("base64url");
  return content + "." + signature(content, secret, doctorId, scope).toString("base64url");
}

export function verifyRotexReceipt(token: string, secret: string | undefined, doctorId: string, scope: RotexScope, now = Date.now()) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret) || token.length > rotexReceiptLength) return null;
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || !timingSafeEqual(signature(match[1], secret, doctorId, scope), Buffer.from(match[2], "base64url"))) return null;
  try {
    const parsed = receiptSchema.safeParse(JSON.parse(Buffer.from(match[1], "base64url").toString("utf8")));
    if (!parsed.success) return null;
    const receipt = parsed.data;
    const age = now - Date.parse(receipt.issuedAt ?? receipt.result.receivedAt);
    return age >= -5000 && age <= receiptLifetimeMs ? receipt : null;
  } catch {
    return null;
  }
}
