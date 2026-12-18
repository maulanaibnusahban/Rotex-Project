import { JournalStatus, MeasurementMethod, MovementType, Role, ShoulderSide, TherapyMode, type Prisma } from "@prisma/client";
import { z } from "zod";
import { database } from "@/src/lib/db";
import { assignedPatient, dayKey, dayMs, first, idField, parseLocal, personName, type Query } from "./core";
import { modeLabels, movementLabels, sideLabels, type RotexSpeedLevels } from "./clinical-labels";
import { resultMethodLabels, rotexResultMethod, sessionTestResults, testResultSelect } from "./exam-results";

export type ReportActor = { id: string; role: Role };
export const chartFilters = z.object({
  movement: z.enum(MovementType).optional(), side: z.enum(ShoulderSide).optional(),
  method: z.union([z.enum(MeasurementMethod), z.literal(rotexResultMethod)]).optional(), mode: z.enum(TherapyMode).optional(),
});
export type ChartFilters = z.infer<typeof chartFilters>;

export function getFilters(query: Query, role: Role): ChartFilters {
  return {
    movement: chartFilters.shape.movement.safeParse(first(query.movement)).data,
    side: chartFilters.shape.side.safeParse(first(query.side)).data,
    method: role === Role.DOCTOR ? chartFilters.shape.method.safeParse(first(query.method)).data : undefined,
    mode: chartFilters.shape.mode.safeParse(first(query.mode)).data,
  };
}

export function getPeriod(query: Query, now = new Date()) {
  const from = first(query.from) || dayKey(new Date(now.getTime() - 90 * dayMs));
  const to = first(query.to) || dayKey(now);
  const start = parseLocal(from + "T00:00");
  const endDay = parseLocal(to + "T00:00");
  if (!start || !endDay || endDay < start) return null;
  return { from, to, start, end: new Date(endDay.getTime() + dayMs) };
}
export type ReportPeriod = NonNullable<ReturnType<typeof getPeriod>>;

export async function reportSubject(actor: ReportActor, patientId: string) {
  if (!idField.safeParse(patientId).success || actor.role === Role.ADMIN || (actor.role === Role.PATIENT && actor.id !== patientId)) return null;
  return database().patientProfile.findFirst({
    where: { userId: patientId, ...(actor.role === Role.DOCTOR ? assignedPatient(actor.id) : {}) }, select: personName,
  });
}

export function patientScope(actor: ReportActor, patientId: string) {
  return {
    patientId: actor.role === Role.PATIENT ? actor.id : patientId,
    patient: actor.role === Role.DOCTOR ? assignedPatient(actor.id) : undefined,
  };
}

export function reportLink(patientId: string, period: ReportPeriod, filters: ChartFilters = {}) {
  const params = new URLSearchParams({ from: period.from, to: period.to });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  return "/reports/" + patientId + "?" + params.toString();
}

export const finalJournalSelect = {
  id: true, therapyAt: true, mode: true, doctor: { select: personName }, ...testResultSelect,
} satisfies Prisma.TherapySessionSelect;
type MeasuredJournal = Prisma.TherapySessionGetPayload<{ select: typeof finalJournalSelect }>;
export type RomPoint = RotexSpeedLevels & { id: string; journalId: string; timestamp: number; degrees: number; doctor: string };
export type RomSeries = { key: string; label: string; points: RomPoint[] };

export function groupRom(journals: MeasuredJournal[], filters: ChartFilters, role: Role): RomSeries[] {
  const showMethods = role === Role.DOCTOR;
  const grouped = new Map<string, RomSeries>();
  for (const journal of journals) for (const row of sessionTestResults(journal)) {
    const { movement, mode } = row;
    if (!movement || (filters.movement && movement !== filters.movement) || (filters.side && row.shoulderSide !== filters.side) ||
      (showMethods && filters.method && row.method !== filters.method) || (filters.mode && mode !== filters.mode)) continue;
    // Metode "lain" hanya sebanding jika rincian pengukurannya sama.
    const methodDetail = row.method === MeasurementMethod.OTHER ? row.methodNotes ?? "" : "";
    const key = JSON.stringify([row.movement, row.shoulderSide, row.method, methodDetail.trim().toLowerCase(), mode]);
    const label = [
      movementLabels[movement], sideLabels[row.shoulderSide],
      ...(showMethods ? [resultMethodLabels[row.method], methodDetail] : []),
      mode ? modeLabels[mode] : "",
    ].filter(Boolean).join(" · ");
    const series = grouped.get(key) ?? { key, label, points: [] };
    series.points.push({
      id: row.id, journalId: journal.id, timestamp: journal.therapyAt.getTime(), degrees: row.actualAngle, doctor: journal.doctor.user.name,
      speedLevel: row.receivedAt ? row.speedLevel : null, selectedSpeedLevel: row.receivedAt ? row.selectedSpeedLevel : null,
    });
    grouped.set(key, series);
  }
  const series = [...grouped.values()].sort((a, b) => a.label.localeCompare(b.label, "id") || a.key.localeCompare(b.key));
  if (showMethods) return series;

  // Seri dengan label pasien yang sama tetap terpisah agar hanya data yang sebanding dihubungkan.
  const labelCounts = new Map<string, number>();
  for (const { label } of series) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  const labelIndexes = new Map<string, number>();
  return series.map(({ label, points }) => {
    const index = (labelIndexes.get(label) ?? 0) + 1;
    labelIndexes.set(label, index);
    return { points, key: points[0].id, label: labelCounts.get(label)! > 1 ? label + " · Seri " + index : label };
  });
}

export async function readProgress(actor: ReportActor, patientId: string, period: ReportPeriod, filters: ChartFilters) {
  const rows = await database().therapySession.findMany({
    where: { ...patientScope(actor, patientId), status: JournalStatus.FINALIZED, therapyAt: { gte: period.start, lt: period.end } },
    select: finalJournalSelect, orderBy: [{ therapyAt: "asc" }, { id: "asc" }],
  });
  return groupRom(rows, filters, actor.role);
}
