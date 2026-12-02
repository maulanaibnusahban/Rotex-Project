import { JournalStatus, type Prisma } from "@prisma/client";

export const finalLogs = { status: JournalStatus.FINALIZED } as const;
export const finalLogCount = { therapySessions: { where: finalLogs } } as const;

export function doctorDrafts(doctorId: string) {
  return { doctorId, status: JournalStatus.DRAFT } as const;
}

export function logWorkflowSelect(doctorId: string) {
  return {
    _count: { select: finalLogCount },
    therapySessions: {
      where: doctorDrafts(doctorId),
      orderBy: [{ isInitialAssessment: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
      take: 1,
      select: { id: true, appointmentId: true },
    },
  } satisfies Prisma.PatientProfileSelect;
}

type LogWorkflow = Prisma.PatientProfileGetPayload<{ select: ReturnType<typeof logWorkflowSelect> }>;

export function logShortcut(patientId: string, workflow: LogWorkflow) {
  const newLog = "/doctor/journals/new?patient=" + patientId;
  if (workflow._count.therapySessions > 0) return { label: "Buat log terapi", href: newLog };
  const draft = workflow.therapySessions[0];
  return draft
    ? { label: "Lanjutkan pemeriksaan awal", href: "/doctor/journals/" + draft.id }
    : { label: "Mulai pemeriksaan awal", href: newLog };
}
