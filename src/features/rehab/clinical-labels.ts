import type { AppointmentStatus, MeasurementMethod, MovementType, RotexResultStatus, SessionShoulderSide, TherapyMode } from "@prisma/client";

export const movementLabels: Record<MovementType, string> = {
  FLEXION: "Fleksi", EXTENSION: "Ekstensi", ABDUCTION: "Abduksi", ADDUCTION: "Adduksi",
};

export const maxTherapySpeedLength = 80;
export const maxSymptomOnsetLength = 160;
export const formatAngle = new Intl.NumberFormat("id-ID", { maximumSignificantDigits: 17 }).format;
export const initialAssessmentTitle = "Diagnosis Awal";
export const routineExamTitle = "Pemeriksaan Rutin";
const formatAngleDifference = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2, signDisplay: "exceptZero" }).format;

export function rotexAngleDetails({ mode, targetAngle, actualAngle, finalAngle }: {
  mode: TherapyMode; targetAngle: number | null; actualAngle: number; finalAngle: number | null;
}) {
  if (mode === "ACTIVE") return [
    { label: "ROM maksimum", value: formatAngle(actualAngle) + "°" },
    ...(finalAngle === null ? [] : [{ label: "Sudut akhir", value: formatAngle(finalAngle) + "°" }]),
    ...(targetAngle === null ? [] : [{ label: "Sudut target", value: formatAngle(targetAngle) + "°" }]),
  ];
  return [
    ...(targetAngle === null ? [] : [{ label: "Sudut target", value: formatAngle(targetAngle) + "°" }]),
    { label: "Sudut aktual", value: formatAngle(actualAngle) + "°" },
    ...(targetAngle === null ? [] : [{ label: "Selisih dari target", value: formatAngleDifference(actualAngle - targetAngle) + "°" }]),
  ];
}

export function clinicalRecordTitle(isInitialAssessment: boolean) {
  return isInitialAssessment ? initialAssessmentTitle : routineExamTitle;
}

export function formatSessionMovements(rows: { movement: MovementType }[]) {
  return rows.map(({ movement }) => movementLabels[movement]).join(", ");
}

export const sideLabels: Record<SessionShoulderSide, string> = { LEFT: "Kiri", RIGHT: "Kanan", BOTH: "Kedua bahu" };
export const modeLabels: Record<TherapyMode, string> = { ACTIVE: "Aktif", PASSIVE: "Pasif" };
export const rotexStatusLabels: Record<RotexResultStatus, string> = { PAUSED: "Sementara", COMPLETED: "Selesai" };
export const methodLabels: Record<MeasurementMethod, string> = {
  ROTEX_HANDLE_ANGLE: "Sudut handle ROTEX",
  CALIBRATED_SHOULDER_ANGLE: "Sudut bahu setelah kalibrasi",
  GONIOMETER: "Goniometer",
  OTHER: "Metode lain",
};

export const appointmentLabels: Record<AppointmentStatus, string> = {
  SCHEDULED: "Terjadwal", COMPLETED: "Selesai", CANCELLED: "Dibatalkan", NO_SHOW: "Tidak hadir",
};

export const clinicalNotes = [
  ["chiefComplaint", "Keluhan utama"],
  ["initialCondition", "Kondisi awal dan hasil pemeriksaan"],
  ["observations", "Observasi klinis"],
  ["assessment", "Penilaian atau diagnosis dokter"],
  ["patientResponse", "Respons pasien"],
  ["followUpPlan", "Rencana tindak lanjut"],
  ["postSessionNotes", "Catatan setelah sesi"],
] as const;

export const shoulderIntakeNotes = [
  ["symptomOnset", "Sejak kapan keluhan muncul"],
  ["triggerHistory", "Riwayat cedera atau pemicu keluhan"],
  ["affectedActivities", "Gerakan atau aktivitas yang terganggu"],
] as const;

export const logNotes = [clinicalNotes[0], ...shoulderIntakeNotes, ...clinicalNotes.slice(1)] as const;
