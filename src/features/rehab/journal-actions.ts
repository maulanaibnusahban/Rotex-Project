"use server";

import {
  AuditAction, AuditScope, JournalStatus, MeasurementMethod, MovementType, Prisma, Role, SessionShoulderSide, ShoulderSide, TherapyMode,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/src/features/auth/session";
import { database } from "@/src/lib/db";
import { maxSymptomOnsetLength, maxTherapySpeedLength } from "./clinical-labels";
import { checkAssignment, dateTimeField, DomainError, idField, lockUsers, logAction, mutate, sessionMovements, type WorkFormState } from "./core";
import { doctorDrafts, finalDiagnosis, finalLogs } from "./journal-flow";
import { rotexBatchLimit, rotexDeviceId, rotexReceiptLength, verifyRotexReceipt } from "./rotex-protocol";
import { attachRotexResults, registeredRotexDevice, rotexCaptureKey } from "./rotex-storage";

const text = z.string().trim().max(4000, "Teks maksimal 4.000 karakter.");
const optionalText = text.transform(value => value || null).optional();
const numeric = (max: number) => z.union([
  z.literal("").transform(() => null),
  z.string().regex(/^\d+$/, "Gunakan angka bulat yang tidak negatif.").transform(Number).pipe(z.number().int().max(max)),
]);
const optionalMode = z.union([z.literal("").transform(() => null), z.enum(TherapyMode)]);
const angle = z.string().regex(/^-?\d{1,3}(?:[.,]\d{1,2})?$/, "Isi sudut dengan angka hingga dua desimal.")
  .transform(value => Number(value.replace(",", "."))).pipe(z.number().min(-360, "Sudut minimal −360°.").max(360, "Sudut maksimal 360°."));
const measurement = z.object({
  movement: z.enum(MovementType, "Pilih gerakan pengukuran."), shoulderSide: z.enum(ShoulderSide, "Pilih sisi bahu pengukuran."),
  method: z.enum(MeasurementMethod, "Pilih metode pengukuran."),
  degrees: angle,
  targetAngle: z.union([z.literal("").transform(() => null), angle]).optional().transform(value => value ?? null),
  mode: optionalMode, methodNotes: z.string().trim().max(255),
}).refine(row => row.method !== MeasurementMethod.OTHER || Boolean(row.methodNotes), "Isi rincian metode pengukuran.");

const measurements = z.string().max(26000).transform((value, ctx) => {
  try { return JSON.parse(value) as unknown; }
  catch {
    ctx.addIssue({ code: "custom", message: "Daftar pengukuran tidak dapat dibaca." });
    return z.NEVER;
  }
}).pipe(z.array(measurement).max(32)).transform(rows => rows.map(row => ({
  ...row, methodNotes: row.methodNotes || null,
})));

const journal = z.object({
  id: z.union([z.literal(""), idField]),
  stamp: z.union([z.literal(""), z.iso.datetime()]),
  rotexSessionId: z.uuid().optional(),
  intent: z.enum(["draft", "finalize", "amend"]).default("draft"),
  isInitial: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  patientId: idField, appointmentId: z.union([z.literal("").transform(() => null), idField]),
  therapyAt: dateTimeField,
  shoulderSide: z.union([z.literal("").transform(() => null), z.enum(SessionShoulderSide)]).optional(),
  mode: optionalMode.optional(), durationMinutes: numeric(65535).optional(),
  speed: z.string().trim().max(maxTherapySpeedLength, `Kecepatan maksimal ${maxTherapySpeedLength} karakter.`).transform(value => value || null).optional(),
  chiefComplaint: optionalText, initialCondition: optionalText,
  symptomOnset: z.string().trim().max(maxSymptomOnsetLength, `Teks maksimal ${maxSymptomOnsetLength} karakter.`).transform(value => value || null).optional(),
  triggerHistory: optionalText, affectedActivities: optionalText,
  observations: optionalText, assessment: optionalText, patientResponse: optionalText, followUpPlan: optionalText, postSessionNotes: optionalText,
  reason: z.string().trim().max(2000).default(""), measurements: measurements.optional(),
}).superRefine((row, ctx) => {
  if (row.isInitial && row.intent !== "draft") {
    const required = {
      chiefComplaint: "Isi keluhan utama pada bahu.", initialCondition: "Catat temuan pemeriksaan bahu.",
      assessment: "Isi penilaian atau diagnosis dokter.", followUpPlan: "Isi rencana tindak lanjut.", shoulderSide: "Pilih sisi bahu.",
    } as const;
    for (const field of Object.keys(required) as (keyof typeof required)[]) {
      if (!row[field]) ctx.addIssue({ code: "custom", path: [field], message: required[field] });
    }
  }
  if (row.intent === "amend" && !row.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Tuliskan alasan koreksi." });
});

const clinicalSnapshot = (record: object): Prisma.InputJsonObject => JSON.parse(JSON.stringify(record)) as Prisma.InputJsonObject;
const logDetails = {
  measurements: { orderBy: { id: "asc" } }, movements: sessionMovements, rotexResults: { orderBy: { id: "asc" } },
} satisfies Prisma.TherapySessionInclude;

export async function saveJournal(_: WorkFormState, form: FormData) {
  const doctor = await requireUser(Role.DOCTOR);
  const receipts = z.array(z.string().max(rotexReceiptLength)).max(rotexBatchLimit).safeParse(form.getAll("rotexReceipt"));
  if (!receipts.success) return { errors: { rotexReceipt: ["Daftar hasil ROTEX tidak valid. Hapus hasil yang belum tersimpan dan terima ulang."] } };
  return mutate(journal, form, async ({
    id, stamp, rotexSessionId, intent, reason, isInitial, patientId, appointmentId, measurements: rows,
    therapyAt, mode, durationMinutes, speed, postSessionNotes, ...diagnosisFields
  }) => {
    const resultSessionId = id || rotexSessionId;
    if (receipts.data.length && (!resultSessionId || isInitial || intent === "amend")) {
      throw new DomainError("Hasil ROTEX hanya dapat ditambahkan pada draf pemeriksaan rutin.");
    }
    const verified = receipts.data.map(token => {
      const receipt = resultSessionId && verifyRotexReceipt(token, process.env.ROTEX_RECEIPT_SECRET, doctor.id, { patientId, sessionId: resultSessionId, stamp });
      if (!receipt) throw new DomainError("Hasil ROTEX tidak sesuai dengan sesi ini atau konfirmasinya kedaluwarsa. Hapus dari isian dan terima ulang.");
      return receipt;
    });
    const results = [...new Map(verified.map(receipt => [receipt.result.id, receipt])).values()];
    const db = database();
    try {
      const sessionId = await db.$transaction(async tx => {
        await lockUsers(tx, [doctor.id, patientId]);
        await checkAssignment(tx, doctor.id, patientId);
        if (!id && rotexSessionId && await tx.therapySession.findFirst({ where: { id: rotexSessionId, doctorId: doctor.id, patientId }, select: { id: true } })) {
          throw new DomainError("Pemeriksaan ini sudah tersimpan. Buka kembali dari riwayat pasien.");
        }
        const previous = id ? await tx.therapySession.findFirst({ where: { id, doctorId: doctor.id, patientId }, include: logDetails }) : null;
        if (id && (!previous || previous.updatedAt.toISOString() !== stamp)) {
          throw new DomainError("Catatan sudah berubah atau tidak tersedia. Muat ulang halaman.");
        }
        if ((intent === "amend") !== (previous?.status === JournalStatus.FINALIZED)) {
          throw new DomainError("Gunakan koreksi dengan alasan untuk mengubah catatan final.");
        }
        if (previous && previous.isInitialAssessment !== isInitial) throw new DomainError("Jenis catatan sudah ditetapkan. Muat ulang halaman.");
        if (intent !== "amend") {
          const finalized = await tx.therapySession.findFirst({ where: { patientId, ...(isInitial ? finalDiagnosis : finalLogs) }, select: { id: true } });
          if (isInitial && finalized) throw new DomainError("Diagnosis awal pasien sudah final. Buka catatan untuk melihat atau mengoreksinya.");
          if (!isInitial && !finalized) throw new DomainError("Finalisasi diagnosis awal sebelum mencatat pemeriksaan rutin.");
        }
        if (isInitial && !previous && await tx.therapySession.findFirst({
          where: { patientId, isInitialAssessment: true, ...doctorDrafts(doctor.id) }, select: { id: true },
        })) throw new DomainError("Draf diagnosis awal sudah tersedia. Buka Pasien Ditugaskan untuk melanjutkan.");
        if (isInitial && rows?.length && !previous?.measurements.length) throw new DomainError("Catat hasil uji melalui Pemeriksaan Rutin.");
        if (!isInitial && intent !== "draft") {
          const previousResultCount = (previous?.measurements.length ?? 0) + (previous?.rotexResults.length ?? 0);
          const resultCount = (rows?.length ?? previous?.measurements.length ?? 0) + (previous?.rotexResults.length ?? 0) + results.length;
          if (!resultCount && (intent === "finalize" || previousResultCount)) {
            throw new DomainError("Tambahkan minimal satu hasil uji sebelum menyimpan pemeriksaan final.");
          }
        }
        if (intent === "amend" && appointmentId !== previous?.appointmentId) throw new DomainError("Jadwal catatan final tidak dapat diganti lewat koreksi.");
        if (appointmentId) {
          const appointment = await tx.appointment.findFirst({ where: { id: appointmentId, doctorId: doctor.id, patientId }, select: { id: true } });
          if (!appointment) throw new DomainError("Jadwal yang dipilih tidak sesuai dengan dokter dan pasien.");
        }
        const now = new Date();
        const data = {
          ...(isInitial ? diagnosisFields : {}), therapyAt, mode, durationMinutes, speed, postSessionNotes,
          appointmentId, isInitialAssessment: isInitial,
          status: intent === "draft" ? JournalStatus.DRAFT : JournalStatus.FINALIZED,
          finalizedAt: intent === "draft" ? null : previous?.finalizedAt ?? now,
          version: (previous?.version ?? 1) + (intent === "amend" ? 1 : 0),
        };
        const current = previous
          ? await tx.therapySession.update({ where: { id: previous.id }, data, select: { id: true } })
          : await tx.therapySession.create({ data: { ...data, id: rotexSessionId, doctorId: doctor.id, patientId }, select: { id: true } });
        if (previous && rows) await tx.romMeasurement.deleteMany({ where: { sessionId: current.id } });
        if (rows?.length) await tx.romMeasurement.createMany({ data: rows.map(row => ({ ...row, sessionId: current.id })) });
        const capturedIds = results.filter(receipt => receipt.issuedAt).map(receipt => receipt.result.id);
        if (capturedIds.length && !await attachRotexResults(tx, capturedIds, current.id, rotexCaptureKey(doctor.id, { patientId, sessionId: current.id }))) {
          throw new DomainError("Hasil ROTEX tidak tersedia untuk pemeriksaan ini. Muat ulang formulir.");
        }
        // Formulir yang sudah terbuka sebelum pembaruan masih dapat memakai tanda terima lama.
        for (const { topic, movement, result } of results.filter(receipt => !receipt.issuedAt)) {
          const deviceId = rotexDeviceId(topic);
          if (!deviceId || result.result_id || !await registeredRotexDevice(tx, { deviceId, topic })) {
            throw new DomainError("Perangkat pada hasil ROTEX ini tidak terdaftar atau tidak aktif.");
          }
          await tx.rotexTestResult.create({ data: {
            id: result.id, topic, deviceId, movement, sessionId: current.id, receivedAt: new Date(result.receivedAt),
            shoulderSide: result.arm, mode: result.mode, targetAngle: result.target_angle, actualAngle: result.actual_angle, finalAngle: result.final_angle,
          } });
        }

        if (intent === "amend" && previous) {
          const after = await tx.therapySession.findUniqueOrThrow({ where: { id: current.id }, include: logDetails });
          await tx.journalRevision.create({ data: {
            sessionId: current.id, authorId: doctor.id, reason, before: clinicalSnapshot(previous), after: clinicalSnapshot(after),
            previousVersion: previous.version, version: after.version,
          } });
          await logAction(tx, doctor.id, AuditAction.JOURNAL_AMENDED, current.id, AuditScope.CLINICAL);
        } else if (intent === "finalize") {
          await logAction(tx, doctor.id, AuditAction.JOURNAL_FINALIZED, current.id, AuditScope.CLINICAL);
        }
        return current.id;
      });
      revalidatePath("/doctor", "layout");
      revalidatePath("/patient", "layout");
      return "/doctor/journals/" + sessionId;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new DomainError("Catatan untuk sesi ini sudah tersimpan. Buka kembali dari jadwal atau riwayat pasien.");
      throw error;
    }
  });
}
