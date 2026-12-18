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

const nominalSpeeds = [1.88, 2.25, 2.65, 3.21, 3.75, 4.50];
const formatNominalSpeed = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;

export type RotexSpeedLevels = { speedLevel: number | null; selectedSpeedLevel: number | null };

function speedLevelLabel(level: number | null) {
  const rate = level === null ? undefined : nominalSpeeds[level - 1];
  return rate === undefined ? null : `Level ${level} (${formatNominalSpeed(rate)}°/s)`;
}

export function rotexSpeedDetails({ speedLevel, selectedSpeedLevel }: RotexSpeedLevels) {
  const used = speedLevelLabel(speedLevel);
  const selected = selectedSpeedLevel === speedLevel ? null : speedLevelLabel(selectedSpeedLevel);
  return [
    ...(used ? [{ label: "Nominal segmen terakhir", value: used }] : []),
    ...(selected ? [{ label: "Nominal pilihan operator", value: selected }] : []),
  ];
}

type RotexCheckpoint = RotexSpeedLevels & { id: string; deviceId: string | null; firmwareSessionId: string | null };

export function groupRotexCheckpoints<T extends RotexCheckpoint>(checkpoints: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const checkpoint of checkpoints) {
    const key = checkpoint.firmwareSessionId ? JSON.stringify([checkpoint.deviceId, checkpoint.firmwareSessionId]) : checkpoint.id;
    const group = groups.get(key);
    if (group) group.push(checkpoint);
    else groups.set(key, [checkpoint]);
  }
  return Array.from(groups, ([key, rows]) => {
    const steps: string[] = [];
    for (const { speedLevel, selectedSpeedLevel } of rows) {
      const used = speedLevelLabel(speedLevel);
      const selected = selectedSpeedLevel === speedLevel ? null : speedLevelLabel(selectedSpeedLevel);
      const step = [used, selected && `pilihan operator ${selected}`].filter(Boolean).join(", ");
      if (step && steps.at(-1) !== step) steps.push(step);
    }
    return { key, rows, speedSequence: steps.join(" lalu ") };
  });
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
