import { randomUUID } from "node:crypto";
import { JournalStatus, Role, RotexResultStatus } from "@prisma/client";
import { getSession, requestSessionHash } from "@/src/features/auth/session";
import { assignedPatient } from "@/src/features/rehab/core";
import { finalLogs } from "@/src/features/rehab/journal-flow";
import { listenForRotexResults, RotexMqttError } from "@/src/features/rehab/rotex-mqtt";
import { getRotexConfig, rotexRequestSchema, rotexWaitMs, sealRotexReceipt, type RotexReceiveEvent, type RotexScope } from "@/src/features/rehab/rotex-protocol";
import { recordRotexPublication, registeredRotexDevice, rotexCaptureKey, rotexResultForPreview } from "@/src/features/rehab/rotex-storage";
import { database } from "@/src/lib/db";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store, no-transform" };
const leaseMs = rotexWaitMs + 15_000;
const accessChanged = "Pemeriksaan atau akses dokter sudah berubah. Muat ulang halaman.";

function fail(message: string, status: number) {
  return Response.json({ message }, { status, headers: noStore });
}

async function scopeIsOpen(doctorId: string, scope: RotexScope) {
  const db = database();
  const [patient, journal] = await Promise.all([
    db.patientProfile.findFirst({
      where: { userId: scope.patientId, ...assignedPatient(doctorId), therapySessions: { some: finalLogs } }, select: { userId: true },
    }),
    db.therapySession.findUnique({
      where: { id: scope.sessionId }, select: { doctorId: true, patientId: true, status: true, updatedAt: true, isInitialAssessment: true },
    }),
  ]);
  if (!patient) return false;
  if (!scope.stamp) return !journal;
  return journal?.doctorId === doctorId && journal.patientId === scope.patientId && !journal.isInitialAssessment &&
    journal.status === JournalStatus.DRAFT && journal.updatedAt.toISOString() === scope.stamp;
}

async function claimDevice(topic: string, leaseId: string) {
  const leases = database().rotexDeviceLease;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + leaseMs);
  const renewed = await leases.updateMany({ where: { topic, expiresAt: { lte: now } }, data: { leaseId, expiresAt } });
  if (renewed.count) return true;
  const created = await leases.createMany({ data: { topic, leaseId, expiresAt }, skipDuplicates: true });
  return created.count === 1;
}

export async function POST(request: Request) {
  // A JSON POST from this browser origin cannot be sent as a cross-origin form.
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" || request.headers.get("sec-fetch-site") === "cross-site") {
    return fail("Permintaan ROTEX tidak valid.", 415);
  }
  const doctor = await getSession();
  const sessionHash = await requestSessionHash();
  if (!doctor || doctor.role !== Role.DOCTOR || !sessionHash) return fail("Masuk sebagai dokter untuk menerima hasil ROTEX.", 403);

  const input = rotexRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail("Pilih jenis gerakan pada formulir pemeriksaan rutin yang aktif.", 400);
  const { movement, seenResultIds, remainingResults, ...scope } = input.data;
  if (!await scopeIsOpen(doctor.id, scope)) return fail("Pemeriksaan rutin belum tersedia atau sudah berubah. Muat ulang halaman.", 409);
  const broker = getRotexConfig();
  if (!broker) return fail("Penerimaan ROTEX belum dikonfigurasi.", 503);
  const db = database();
  if (!await registeredRotexDevice(db, broker)) return fail("Perangkat ROTEX pada topik ini belum terdaftar atau tidak aktif.", 403);

  const leaseId = randomUUID();
  if (!await claimDevice(broker.topic, leaseId)) return fail("ROTEX sedang dipakai pada formulir lain. Coba lagi setelah penerimaan berhenti.", 409);

  const cancellation = new AbortController();
  const cancel = () => cancellation.abort();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      request.signal.addEventListener("abort", cancel, { once: true });
      if (request.signal.aborted) cancel();
      const write = (line: string) => {
        if (!cancellation.signal.aborted) controller.enqueue(encoder.encode(line + "\n"));
      };
      const report = (event: RotexReceiveEvent) => write(JSON.stringify(event));
      const heartbeat = setInterval(() => write(""), 10_000);
      const timeout = new AbortController();
      const deadline = setTimeout(() => timeout.abort(), rotexWaitMs);

      void (async () => {
        try {
          const signal = AbortSignal.any([cancellation.signal, timeout.signal]);
          const captureKey = rotexCaptureKey(doctor.id, scope);
          const seen = new Set(seenResultIds);
          const notices = new Set<"conflict" | "duplicate" | "other-session">();
          let firmwareSessionId: string | null = null;
          let remaining = remainingResults;
          function notice(type: "conflict" | "duplicate" | "other-session") {
            if (notices.has(type)) return;
            notices.add(type);
            report({ type });
          }
          const finished = await listenForRotexResults(broker, signal, report, async (reading, receivedAt) => {
            if (firmwareSessionId && reading.session_id !== firmwareSessionId) {
              notice("other-session");
              return false;
            }
            const [session, open, lease] = await Promise.all([
              db.session.findFirst({
                where: { tokenHash: sessionHash, userId: doctor.id, expiresAt: { gt: new Date() }, user: { isActive: true, role: Role.DOCTOR } },
                select: { tokenHash: true },
              }),
              scopeIsOpen(doctor.id, scope),
              db.rotexDeviceLease.findUnique({ where: { topic: broker.topic, leaseId, expiresAt: { gt: new Date() } } }),
            ]);
            if (signal.aborted) return false;
            if (!session || !open || !lease) throw new RotexMqttError(accessChanged);

            const publication = await recordRotexPublication(db, broker, reading, { key: captureKey, movement, receivedAt }).catch(() => {
              throw new RotexMqttError("Hasil belum dapat disimpan. Mulai menunggu dan kirim ulang hasil dari ROTEX.");
            });
            if (publication.kind === "unregistered") throw new RotexMqttError("Perangkat ROTEX ini memerlukan pendaftaran atau aktivasi.");
            if (publication.kind === "conflict" || publication.kind === "other-session") {
              notice(publication.kind);
              return false;
            }
            const { record } = publication;
            if (record.sessionId || record.captureKey !== captureKey || !record.movement || seen.has(record.id)) {
              notice("duplicate");
              return false;
            }
            if (signal.aborted) return false;

            const result = rotexResultForPreview(record);
            remaining--;
            const keepWaiting = result.status === RotexResultStatus.PAUSED && remaining > 0;
            if (keepWaiting) {
              const now = new Date();
              const updated = await db.rotexDeviceLease.updateMany({
                where: { topic: broker.topic, leaseId, expiresAt: { gt: now } },
                data: { expiresAt: new Date(now.getTime() + leaseMs) },
              });
              if (signal.aborted) return false;
              if (!updated.count) throw new RotexMqttError(accessChanged);
              firmwareSessionId = result.session_id;
              deadline.refresh();
            }
            seen.add(record.id);
            const available = { movement: record.movement, result };
            const receipt = sealRotexReceipt({ topic: broker.topic, ...available, issuedAt: new Date().toISOString() }, broker.receiptSecret, doctor.id, scope);
            report({ type: "result", ...available, receipt });
            return !keepWaiting;
          });
          if (!cancellation.signal.aborted && !finished) {
            report({ type: "error", message: firmwareSessionId
              ? "Waktu tunggu hasil lanjutan habis. Hasil sementara tetap tersedia."
              : "Waktu tunggu habis. Mulai menunggu lagi sebelum menekan EC11." });
          }
        } catch (error) {
          report({ type: "error", message: error instanceof RotexMqttError ? error.message : "Penerimaan ROTEX terputus. Silakan mulai lagi." });
        } finally {
          clearInterval(heartbeat);
          clearTimeout(deadline);
          request.signal.removeEventListener("abort", cancel);
          // Match the lease ID so a late cleanup cannot release another window's claim.
          await db.rotexDeviceLease.deleteMany({ where: { topic: broker.topic, leaseId } }).catch(() => undefined);
          if (!cancellation.signal.aborted) controller.close();
        }
      })();
    },
    cancel,
  });
  return new Response(stream, { headers: { ...noStore, "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" } });
}
