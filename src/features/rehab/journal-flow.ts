import { JournalStatus, type Prisma } from "@prisma/client";
import { clinicalRecordTitle } from "./clinical-labels";

export const finalLogs = { status: JournalStatus.FINALIZED } as const;
export const finalDiagnosis = { ...finalLogs, isInitialAssessment: true } as const;
export const clinicalRecordLinkSelect = { id: true, status: true, isInitialAssessment: true } as const;
type ClinicalRecordLink = Prisma.TherapySessionGetPayload<{ select: typeof clinicalRecordLinkSelect }>;

export function doctorDrafts(doctorId: string) {
  return { doctorId, status: JournalStatus.DRAFT } as const;
}

export function logWorkflowSelect(doctorId: string) {
  return {
    _count: { select: { therapySessions: { where: finalLogs } } },
    therapySessions: {
      where: { isInitialAssessment: true, OR: [finalLogs, doctorDrafts(doctorId)] },
      orderBy: [{ finalizedAt: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
      take: 1,
      select: { ...clinicalRecordLinkSelect, therapyAt: true },
    },
  } satisfies Prisma.PatientProfileSelect;
}

type LogWorkflow = Prisma.PatientProfileGetPayload<{ select: ReturnType<typeof logWorkflowSelect> }>;

export function newLogHref(patientId: string, kind: "diagnosis" | "routine", appointmentId?: string | null) {
  const params = new URLSearchParams({ patient: patientId, kind });
  if (appointmentId) params.set("appointment", appointmentId);
  return "/doctor/journals/new?" + params.toString();
}

export function doctorRecordLink(record: ClinicalRecordLink) {
  const action = record.status === JournalStatus.DRAFT ? "Lanjutkan" : "Buka";
  return { href: "/doctor/journals/" + record.id, label: action + " " + clinicalRecordTitle(record.isInitialAssessment).toLowerCase() };
}

export function diagnosisShortcut(patientId: string, workflow: LogWorkflow, appointmentId?: string) {
  const diagnosis = workflow.therapySessions[0];
  return diagnosis ? doctorRecordLink(diagnosis) : { label: "Mulai diagnosis awal", href: newLogHref(patientId, "diagnosis", appointmentId) };
}

export function logShortcut(patientId: string, workflow: LogWorkflow, appointmentId?: string) {
  // Log final sebelum Diagnosis Awal diperkenalkan tetap dapat dilanjutkan dengan kontrol rutin.
  return workflow._count.therapySessions > 0
    ? { label: "Catat pemeriksaan rutin", href: newLogHref(patientId, "routine", appointmentId) }
    : diagnosisShortcut(patientId, workflow, appointmentId);
}

export function appointmentRecordLinks(patientId: string, appointmentId: string, workflow: LogWorkflow, records: ClinicalRecordLink[], canStart: boolean) {
  const links = records.map(doctorRecordLink);
  if (canStart && (!workflow._count.therapySessions || !records.some(record => !record.isInitialAssessment))) {
    const next = logShortcut(patientId, workflow, appointmentId);
    if (!links.some(link => link.href === next.href)) links.push(next);
  }
  return links;
}
