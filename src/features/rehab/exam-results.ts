import type { Prisma, TherapyMode } from "@prisma/client";
import { methodLabels } from "./clinical-labels";

export const rotexResultMethod = "ROTEX_TEST" as const;
export const resultMethodLabels = { ...methodLabels, [rotexResultMethod]: "Hasil uji ROTEX" };

const checkpointOrder = [{ receivedAt: "asc" }, { id: "asc" }] satisfies Prisma.RotexTestResultOrderByWithRelationInput[];
const speedCheckpointFields = {
  id: true, deviceId: true, firmwareSessionId: true, speedLevel: true, selectedSpeedLevel: true,
} satisfies Prisma.RotexTestResultSelect;

export const rotexSpeedHistory = {
  where: { speedLevel: { not: null } }, orderBy: checkpointOrder, select: speedCheckpointFields,
} satisfies Prisma.RotexTestResultFindManyArgs;

export const testResultSelect = {
  measurements: {
    orderBy: [{ movement: "asc" }, { id: "asc" }],
    select: { id: true, movement: true, shoulderSide: true, degrees: true, targetAngle: true, method: true, methodNotes: true, mode: true },
  },
  rotexResults: {
    orderBy: checkpointOrder,
    select: {
      ...speedCheckpointFields, movement: true, shoulderSide: true, mode: true, targetAngle: true, actualAngle: true, finalAngle: true, receivedAt: true,
      firmwareStatus: true, stopReason: true,
    },
  },
} satisfies Prisma.TherapySessionSelect;

type ExamWithResults = Prisma.TherapySessionGetPayload<{ select: typeof testResultSelect }> & { mode: TherapyMode | null };

export function sessionTestResults(session: ExamWithResults) {
  return [
    ...session.measurements.map(({ degrees, targetAngle, ...row }) => ({
      ...row, actualAngle: Number(degrees), targetAngle: targetAngle === null ? null : Number(targetAngle),
      mode: row.mode ?? session.mode, receivedAt: null,
    })),
    ...session.rotexResults.map(row => ({
      ...row, method: rotexResultMethod, methodNotes: null,
    })),
  ];
}
