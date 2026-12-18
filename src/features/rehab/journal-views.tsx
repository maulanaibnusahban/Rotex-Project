import { randomUUID } from "node:crypto";
import { Activity, CalendarPlus, ChevronLeft, ChevronRight, ClipboardPlus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppointmentStatus, JournalStatus, Prisma, Role } from "@prisma/client";
import { database } from "@/src/lib/db";
import { requireUser } from "@/src/features/auth/session";
import { DashboardEmpty, DashboardHeading } from "@/src/features/dashboard/sections";
import { assignedPatient, dayKey, first, formatDate, formatTime, idField, localInput, longDate, pageNumber, pageSize, personName, sessionMovements, type Query } from "./core";
import { appointmentLabels, clinicalNotes, clinicalRecordTitle, formatAngle, formatSessionMovements, groupRotexCheckpoints, initialAssessmentTitle, logNotes, maxSymptomOnsetLength, maxTherapySpeedLength, modeLabels, movementLabels, rotexAngleDetails, rotexSpeedDetails, rotexStatusLabels, routineExamTitle, shoulderIntakeNotes, sideLabels } from "./clinical-labels";
import { MeasurementFields } from "./journal-fields";
import { saveJournal } from "./journal-actions";
import { appointmentRecordLinks, clinicalRecordLinkSelect, diagnosisShortcut, logShortcut, logWorkflowSelect, newLogHref } from "./journal-flow";
import { RotexCaptureFields } from "./rotex-capture-fields";
import { getRotexConfig, rotexBatchLimit } from "./rotex-protocol";
import { resultMethodLabels, rotexSpeedHistory, sessionTestResults, testResultSelect } from "./exam-results";
import { Field, FieldNote, WorkForm } from "./work-form";
import { Pagination, WorkPanel } from "./view";

const fullJournal = {
  doctor: { select: personName }, patient: { select: personName }, movements: sessionMovements, ...testResultSelect,
} satisfies Prisma.TherapySessionInclude;
type ClinicalJournal = Prisma.TherapySessionGetPayload<{ include: typeof fullJournal }>;
function ResultsTable({ results, showMethods }: { results: ReturnType<typeof sessionTestResults>; showMethods: boolean }) {
  if (!results.length) return <DashboardEmpty>Belum ada hasil uji pada pemeriksaan ini.</DashboardEmpty>;
  const manual = results.filter(result => result.receivedAt === null);
  const rotex = results.filter(result => result.receivedAt !== null);
  const showMode = manual.some(result => result.mode);
  return <>
    {manual.length > 0 && <div className="dashboard-table-container"><table className="dashboard-table work-table work-results-table">
    <thead><tr><th scope="col">Gerakan / sisi</th><th scope="col">Sudut target</th><th scope="col">Sudut aktual</th>
      {(showMethods || showMode) && <th scope="col">{showMethods ? "Metode / mode" : "Mode"}</th>}
    </tr></thead>
    <tbody>{manual.map(result => <tr key={result.id}>
      <td>{result.movement ? movementLabels[result.movement] : "Gerakan belum dicatat"}<span className="dashboard-meta">{sideLabels[result.shoulderSide]}</span>
      </td>
      <td>{result.targetAngle === null ? "—" : formatAngle(result.targetAngle) + "°"}</td>
      <td>{formatAngle(result.actualAngle)}°</td>
      {(showMethods || showMode) && <td>{showMethods ? <>
        {resultMethodLabels[result.method]}
        {result.methodNotes && <span className="dashboard-meta">{result.methodNotes}</span>}
        {result.mode && <span className="dashboard-meta">{modeLabels[result.mode]}</span>}
      </> : result.mode ? modeLabels[result.mode] : "—"}</td>}
    </tr>)}</tbody>
    </table></div>}
    {rotex.length > 0 && <div className="dashboard-table-container"><table className="dashboard-table work-table work-results-table">
      <thead><tr><th scope="col">Gerakan / sisi</th><th scope="col">Mode terapi</th><th scope="col">Hasil uji</th><th scope="col">Diterima (WIB)</th></tr></thead>
      {groupRotexCheckpoints(rotex).map(({ key, rows, speedSequence }) => <tbody key={key}>
      {speedSequence && <tr><th scope="rowgroup" colSpan={4}>
        Sesi ROTEX <span className="dashboard-meta">Level nominal {speedSequence}</span>
      </th></tr>}
      {rows.map(result => <tr key={result.id}>
        <td>{result.movement ? movementLabels[result.movement] : "Gerakan belum dicatat"}<span className="dashboard-meta">{sideLabels[result.shoulderSide]}</span></td>
        <td>{modeLabels[result.mode]}{showMethods && <span className="dashboard-meta">{resultMethodLabels[result.method]}</span>}</td>
        <td><dl className="work-rotex-angles">
          {rotexAngleDetails(result).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          {rotexSpeedDetails(result).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          {result.firmwareStatus && <div><dt>Status pengukuran</dt><dd>{rotexStatusLabels[result.firmwareStatus]}</dd></div>}
          {result.stopReason && <div><dt>Alasan berhenti</dt><dd className="work-copy">{result.stopReason}</dd></div>}
        </dl></td>
        <td><time dateTime={result.receivedAt.toISOString()}>{formatDate(result.receivedAt)}
          <span className="dashboard-meta">{formatTime(result.receivedAt)}</span></time></td>
      </tr>)}</tbody>)}
    </table></div>}
  </>;
}

function JournalContents({ row, showMethods }: { row: ClinicalJournal; showMethods: boolean }) {
  const results = sessionTestResults(row);
  const notes = logNotes.filter(([field]) => row[field]);
  return <>
    <WorkPanel title={row.isInitialAssessment ? "Informasi diagnosis" : "Informasi pemeriksaan"}>
      <dl className="account-details work-form work-grid">
        <div><dt>Pasien</dt><dd>{row.patient.user.name}</dd></div>
        <div><dt>Dokter</dt><dd>{row.doctor.user.name}</dd></div>
        <div><dt>Tanggal pemeriksaan</dt><dd>{longDate(row.therapyAt)} · {formatTime(row.therapyAt)} WIB</dd></div>
        <div><dt>Status / versi</dt><dd>{row.status === JournalStatus.FINALIZED ? "Final" : "Draf"} · Versi {row.version}</dd></div>
        {row.finalizedAt && <div><dt>Difinalisasi</dt><dd>{formatDate(row.finalizedAt)} · {formatTime(row.finalizedAt)} WIB</dd></div>}
        {row.shoulderSide && <div><dt>Sisi bahu</dt><dd>{sideLabels[row.shoulderSide]}</dd></div>}
        {row.mode && <div><dt>Mode terapi</dt><dd>{modeLabels[row.mode]}</dd></div>}
        {row.durationMinutes !== null && <div><dt>Durasi</dt><dd>{row.durationMinutes} menit</dd></div>}
        {row.speed && <div><dt>Kecepatan</dt><dd className="work-copy">{row.speed}</dd></div>}
        {row.movements.length > 0 && <div><dt>Jenis gerakan</dt><dd>{formatSessionMovements(row.movements)}</dd></div>}
        {row.painScore !== null && <div><dt>Skor nyeri</dt><dd>{row.painScore} dari {row.painScaleMaximum}</dd></div>}
      </dl>
    </WorkPanel>
    {(!row.isInitialAssessment || results.length > 0) && <WorkPanel title="Hasil uji"><ResultsTable results={results} showMethods={showMethods} /></WorkPanel>}
    {notes.length > 0 && <WorkPanel title={row.isInitialAssessment ? "Hasil diagnosis" : "Catatan dokter"}>
      <dl className="account-details work-form">
        {notes.map(([field, label]) => <div key={field}>
          <dt>{field === "postSessionNotes" && !row.isInitialAssessment ? "Catatan perkembangan" : label}</dt>
          <dd className="work-copy">{row[field]}</dd>
        </div>)}
      </dl>
    </WorkPanel>}
  </>;
}

type Choice = { id: string; name: string };
type AppointmentOption = { id: string; startAt: Date };

function DiagnosisFields({ row }: { row?: ClinicalJournal }) {
  const [onset, ...intakeTextFields] = shoulderIntakeNotes;
  return <>
    <section className="work-subsection">
      <h3>Keluhan dan riwayat bahu</h3>
      <Field as="textarea" name="chiefComplaint" label="Keluhan utama pada bahu" required rows={3} maxLength={4000} defaultValue={row?.chiefComplaint ?? ""} />
      <Field name={onset[0]} label={onset[1]} maxLength={maxSymptomOnsetLength} defaultValue={row?.[onset[0]] ?? ""} />
      {intakeTextFields.map(([field, label]) => <Field as="textarea" key={field} name={field} label={label} rows={2} maxLength={4000} defaultValue={row?.[field] ?? ""} />)}
    </section>
    <section className="work-subsection">
      <h3>Temuan dan penilaian dokter</h3>
      <Field as="textarea" name="initialCondition" label="Temuan pemeriksaan bahu" required rows={3} maxLength={4000} defaultValue={row?.initialCondition ?? ""} />
      {clinicalNotes.slice(2, 6).map(([field, label]) => <Field as="textarea" key={field} name={field} label={label}
        required={field === "assessment" || field === "followUpPlan"} rows={3} maxLength={4000} defaultValue={row?.[field] ?? ""} />)}
      {row?.postSessionNotes && <Field as="textarea" name="postSessionNotes" label="Catatan setelah sesi" rows={3} maxLength={4000} defaultValue={row.postSessionNotes} />}
    </section>
  </>;
}

function SessionParameters({ row, therapyModeField }: { row?: ClinicalJournal; therapyModeField?: ReactNode }) {
  return <details className="work-intake-options" open={Boolean(row?.durationMinutes != null || row?.speed || (therapyModeField && row?.mode)) || undefined}>
    <summary className="text-link">Detail terapi (opsional)</summary>
    <div className="work-grid">
      {therapyModeField}
      <Field name="durationMinutes" label="Durasi (menit)" type="number" min={0} defaultValue={row?.durationMinutes ?? ""} />
      <Field name="speed" label="Kecepatan" placeholder="Nilai dan satuan atau tingkat" maxLength={maxTherapySpeedLength} defaultValue={row?.speed ?? ""} />
    </div>
  </details>;
}

function Editor({ row, patient, appointments, linked, isInitial }: {
  row?: ClinicalJournal;
  patient: Choice;
  appointments: AppointmentOption[];
  linked?: AppointmentOption;
  isInitial: boolean;
}) {
  const final = row?.status === JournalStatus.FINALIZED;
  const stamp = row?.updatedAt.toISOString() ?? "";
  const finalizeLabel = isInitial ? "Finalisasi diagnosis awal" : "Finalisasi pemeriksaan rutin";
  const rotexScope = final || isInitial ? null : { patientId: patient.id, sessionId: row?.id ?? randomUUID(), stamp };
  const therapyModeField = <Field as="select" name="mode" label="Mode terapi" defaultValue={row?.mode ?? ""}>
    <option value="">Pilih mode terapi</option>
    {Object.entries(modeLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
  </Field>;
  const manual = <MeasurementFields initial={row?.measurements.map(item => ({
    movement: item.movement, shoulderSide: item.shoulderSide, method: item.method,
    degrees: item.degrees.toString(), targetAngle: item.targetAngle?.toString() ?? "", mode: item.mode ?? "", methodNotes: item.methodNotes ?? "",
  })) ?? []} />;
  return <WorkForm action={saveJournal} className="work-form" key={patient.id + ":" + (row?.id ?? "new") + ":" + stamp}>
    <input type="hidden" name="id" value={row?.id ?? ""} /><input type="hidden" name="stamp" value={stamp} />
    <input type="hidden" name="patientId" value={patient.id} />
    <input type="hidden" name="isInitial" value={String(isInitial)} />
    <section className="work-subsection work-exam-info">
      <h3>Informasi pemeriksaan</h3>
      <div className="work-grid work-exam-fields">
        <Field name="patientName" label="Pasien" value={patient.name} readOnly />
        {final ? <input type="hidden" name="appointmentId" value={row.appointmentId ?? ""} />
          : linked ? <>
            <input type="hidden" name="appointmentId" value={linked.id} />
            <Field name="appointmentSummary" label="Jadwal terkait" value={longDate(linked.startAt) + " · " + formatTime(linked.startAt) + " WIB"} readOnly />
          </> : <Field as="select" name="appointmentId" label="Jadwal terkait" defaultValue={row?.appointmentId ?? ""}>
            <option value="">Sesi tanpa jadwal</option>{appointments.map(item => <option key={item.id} value={item.id}>{longDate(item.startAt)} · {formatTime(item.startAt)} WIB</option>)}
          </Field>}
        <Field name="therapyAt" label="Tanggal dan jam (WIB)" type="datetime-local" required defaultValue={localInput(row?.therapyAt ?? linked?.startAt ?? new Date())} />
        {isInitial && <Field as="select" name="shoulderSide" label="Sisi bahu" required defaultValue={row?.shoulderSide ?? ""}>
          <option value="">Pilih sisi</option>{Object.entries(sideLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </Field>}
      </div>
    </section>
    {isInitial ? <DiagnosisFields row={row} /> : <>
      {rotexScope ? <RotexCaptureFields key={rotexScope.sessionId} scope={rotexScope} enabled={Boolean(getRotexConfig())}
        limit={rotexBatchLimit} manual={manual} therapyModeField={therapyModeField} /> :
        <section className="work-subsection"><h3>Hasil uji</h3>{therapyModeField}<FieldNote name="measurements" />{manual}</section>}
      {row && row.rotexResults.length > 0 && <section className="work-subsection">
        <h3>Hasil uji ROTEX tersimpan</h3>
        <ResultsTable results={sessionTestResults(row).filter(result => result.receivedAt)} showMethods />
      </section>}
      <Field as="textarea" name="postSessionNotes" label="Catatan perkembangan (opsional)" rows={3} maxLength={4000} defaultValue={row?.postSessionNotes ?? ""} />
      <SessionParameters row={row} />
    </>}
    {isInitial && row && <>
      {(row.mode || row.durationMinutes !== null || row.speed) && <SessionParameters row={row} therapyModeField={therapyModeField} />}
      {row.measurements.length > 0 && <details className="work-intake-options">
        <summary className="text-link">Pengukuran tersimpan</summary><FieldNote name="measurements" />{manual}
      </details>}
    </>}
    {final && <Field as="textarea" name="reason" label="Alasan koreksi" required rows={3} maxLength={2000} />}
    {final
      ? <button type="submit" name="intent" value="amend" className="button button-primary"
        data-confirm-title="Simpan koreksi?" data-confirm="Isi sebelumnya akan tersimpan dalam riwayat versi.">Simpan koreksi</button>
      : <div className="button-row">
        <button type="submit" name="intent" value="draft" className="button button-secondary">Simpan draf</button>
        <button type="submit" name="intent" value="finalize" className="button button-primary"
          data-confirm-title={finalizeLabel + "?"} data-confirm-label="Finalisasi"
          data-confirm={isInitial ? "Pasien dapat membaca diagnosis yang sudah final di riwayat." : "Pasien dapat membaca hasil pemeriksaan yang sudah final di riwayat."}>
          {finalizeLabel}
        </button>
      </div>}
  </WorkForm>;
}

async function availableAppointments(doctorId: string, patientId: string, isInitial: boolean, current?: string | null) {
  return database().appointment.findMany({
    where: { doctorId, patientId, OR: [{ journals: { none: { isInitialAssessment: isInitial } } }, ...(current ? [{ id: current }] : [])] },
    orderBy: [{ startAt: "desc" }, { id: "desc" }], select: { id: true, startAt: true },
  });
}

export async function NewJournal({ query }: { query: Query }) {
  const doctor = await requireUser(Role.DOCTOR);
  const db = database();
  const patientId = first(query.patient);
  const appointmentId = first(query.appointment);
  const kind = first(query.kind);
  const scope = assignedPatient(doctor.id);
  if (kind && kind !== "diagnosis" && kind !== "routine") notFound();
  if (!patientId) {
    if (appointmentId) notFound();
    const patients = await db.patientProfile.findMany({ where: scope, select: personName, orderBy: { user: { name: "asc" } } });
    return <div className="dashboard-overview">
      <DashboardHeading title="Buat Log Terapi" description="Pilih pasien untuk mencatat diagnosis awal atau pemeriksaan rutin." />
      <WorkPanel title="Pasien ditugaskan">
        {patients.length ? <form method="get" className="work-form">
          {kind && <input type="hidden" name="kind" value={kind} />}
          <Field as="select" name="patient" label="Pasien" required defaultValue="">
            <option value="">Pilih pasien</option>{patients.map(({ user }) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </Field>
          <div className="button-row"><button className="button button-primary">Lanjutkan</button></div>
        </form> : <DashboardEmpty>Administrator perlu membuat penugasan aktif terlebih dahulu.</DashboardEmpty>}
      </WorkPanel>
    </div>;
  }
  if (!idField.safeParse(patientId).success || (appointmentId && !idField.safeParse(appointmentId).success)) notFound();
  const patient = await db.patientProfile.findFirst({
    where: { userId: patientId, ...scope }, select: { ...personName, ...logWorkflowSelect(doctor.id) },
  });
  if (!patient) notFound();
  const needsDiagnosis = patient._count.therapySessions === 0;
  const isInitial = kind === "diagnosis" || (!kind && needsDiagnosis);
  if (!isInitial && needsDiagnosis) redirect(diagnosisShortcut(patientId, patient, appointmentId).href);
  const diagnosis = patient.therapySessions[0];
  if (isInitial && diagnosis) redirect("/doctor/journals/" + diagnosis.id);
  const [appointments, appointment] = await Promise.all([
    availableAppointments(doctor.id, patientId, isInitial),
    appointmentId ? db.appointment.findFirst({
      where: { id: appointmentId, doctorId: doctor.id, patientId },
      select: { id: true, startAt: true, journals: { where: { isInitialAssessment: isInitial }, select: { id: true } } },
    }) : null,
  ]);
  if (appointmentId && !appointment) notFound();
  if (appointment?.journals[0]) redirect("/doctor/journals/" + appointment.journals[0].id);
  return <div className="dashboard-overview">
    <DashboardHeading title={clinicalRecordTitle(isInitial)}
      description={isInitial ? "Catat riwayat bahu, temuan pemeriksaan, dan penilaian dokter." : "Catat hasil uji dan perkembangan pasien pada kunjungan ini."}
      action={<Link className="button button-secondary" href={appointment ? "/doctor/appointments/" + appointment.id : "/doctor/patients/" + patientId}>{appointment ? "Kembali ke jadwal" : "Kembali ke detail pasien"}</Link>} />
    <WorkPanel title={patient.user.name}>
      <Editor patient={patient.user} appointments={appointments} linked={appointment ?? undefined} isInitial={isInitial} />
    </WorkPanel>
  </div>;
}

export async function JournalDetails({ id, audience }: { id: string; audience: "DOCTOR" | "PATIENT" }) {
  const actor = await requireUser(audience);
  if (!idField.safeParse(id).success) notFound();
  const row = await database().therapySession.findFirst({
    where: { id, ...(audience === Role.PATIENT ? { patientId: actor.id, status: JournalStatus.FINALIZED }
      : { patient: assignedPatient(actor.id), OR: [{ doctorId: actor.id }, { status: JournalStatus.FINALIZED }] }) },
    include: fullJournal,
  });
  if (!row) notFound();
  const own = audience === Role.DOCTOR && row.doctorId === actor.id;
  const editableDraft = own && row.status === JournalStatus.DRAFT;
  const isInitial = row.isInitialAssessment;
  const title = clinicalRecordTitle(isInitial);
  const revisions = own && row.status === JournalStatus.FINALIZED ? await database().journalRevision.findMany({
    where: { sessionId: id, session: { doctorId: actor.id, patient: assignedPatient(actor.id) } },
    orderBy: { version: "desc" }, select: { id: true, previousVersion: true, version: true, reason: true, createdAt: true, author: { select: personName } },
  }) : [];
  return <div className="dashboard-overview">
    <DashboardHeading title={editableDraft ? "Draf " + title : title} description={row.patient.user.name + " · " + longDate(row.therapyAt)}
      action={<div className="button-row">
        <Link className="button button-secondary" href={audience === Role.PATIENT ? "/patient/history" : "/doctor/patients/" + row.patientId}>Kembali</Link>
        {audience === Role.DOCTOR && isInitial && row.status === JournalStatus.FINALIZED &&
          <Link className="button button-primary" href={newLogHref(row.patientId, "routine", own ? row.appointmentId : null)}>Catat pemeriksaan rutin</Link>}
      </div>} />
    {editableDraft
      ? <WorkPanel title="Lanjutkan draf"><Editor row={row} patient={row.patient.user} isInitial={isInitial} appointments={await availableAppointments(actor.id, row.patientId, isInitial, row.appointmentId)} /></WorkPanel>
      : <JournalContents row={row} showMethods={audience === Role.DOCTOR} />}
    {own && !editableDraft && <WorkPanel title="Koreksi dan riwayat versi">
      <details className="work-form"><summary className="text-link">{isInitial ? "Koreksi diagnosis awal" : "Koreksi pemeriksaan rutin"}</summary>
        <Editor row={row} patient={row.patient.user} appointments={[]} isInitial={isInitial} />
      </details>
      {revisions.length > 0 && <ul className="dashboard-list">{revisions.map(item => <li key={item.id}>
        <strong>Versi {item.previousVersion} → {item.version}</strong>
        <span className="dashboard-meta">{item.author.user.name} · {formatDate(item.createdAt)} {formatTime(item.createdAt)} WIB</span>
        <p className="work-copy">{item.reason}</p>
      </li>)}</ul>}
    </WorkPanel>}
  </div>;
}

export async function DoctorJournals({ query }: { query: Query }) {
  const doctor = await requireUser(Role.DOCTOR);
  const db = database();
  const page = pageNumber(query);
  const filter = first(query.status);
  const kind = first(query.kind);
  const where = { doctorId: doctor.id, patient: assignedPatient(doctor.id),
    isInitialAssessment: kind === "diagnosis" ? true : kind === "routine" ? false : undefined,
    status: filter === JournalStatus.DRAFT || filter === JournalStatus.FINALIZED ? filter : undefined };
  const [count, rows] = await Promise.all([
    db.therapySession.count({ where }),
    db.therapySession.findMany({
      where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
      select: { id: true, therapyAt: true, status: true, isInitialAssessment: true, patient: { select: personName }, rotexResults: rotexSpeedHistory },
    }),
  ]);
  return <div className="dashboard-overview">
    <DashboardHeading title="Log Terapi" description="Kelola diagnosis awal dan pemeriksaan rutin pasien yang ditugaskan."
      action={<Link className="button button-primary" href="/doctor/journals/new">Buat log terapi</Link>} />
    <WorkPanel title="Daftar log terapi">
      <form className="work-filter" method="get">
        <Field as="select" name="kind" label="Jenis catatan" defaultValue={kind}>
          <option value="">Semua</option><option value="diagnosis">{initialAssessmentTitle}</option><option value="routine">{routineExamTitle}</option>
        </Field>
        <Field as="select" name="status" label="Status" defaultValue={filter}><option value="">Semua</option><option value="DRAFT">Draf</option><option value="FINALIZED">Final</option></Field>
        <button className="button button-secondary">Terapkan</button>
      </form>
      {!rows.length ? <DashboardEmpty>Belum ada log terapi dalam daftar ini.</DashboardEmpty> : <table className="dashboard-table">
        <thead><tr><th scope="col">Pasien</th><th scope="col">Tanggal sesi</th><th scope="col">Status</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td><Link className="text-link" href={"/doctor/journals/" + row.id}>{row.patient.user.name}</Link>
            <span className="dashboard-meta">{clinicalRecordTitle(row.isInitialAssessment)}</span></td>
          <td>{formatDate(row.therapyAt)}<span className="dashboard-meta">{formatTime(row.therapyAt)} WIB</span>
            {groupRotexCheckpoints(row.rotexResults).map(({ key, speedSequence }) => speedSequence &&
              <span key={key} className="dashboard-meta work-copy">Level nominal {speedSequence}</span>)}
          </td><td>{row.status === JournalStatus.DRAFT ? "Draf" : "Final"}</td>
        </tr>)}</tbody>
      </table>}
      <Pagination query={query} total={count} page={page} size={pageSize} />
    </WorkPanel>
  </div>;
}

export async function DoctorPatients({ query }: { query: Query }) {
  const doctor = await requireUser(Role.DOCTOR);
  const db = database();
  const page = pageNumber(query);
  const q = first(query.q).trim().slice(0, 100);
  const scope = assignedPatient(doctor.id);
  const where = { ...scope, user: { ...scope.user, name: q ? { contains: q } : undefined } };
  const [count, rows] = await Promise.all([
    db.patientProfile.count({ where }),
    db.patientProfile.findMany({
      where, orderBy: [{ user: { name: "asc" } }, { userId: "asc" }], skip: (page - 1) * pageSize, take: pageSize,
      select: { ...personName, ...logWorkflowSelect(doctor.id) },
    }),
  ]);
  return <div className="dashboard-overview">
    <DashboardHeading title="Pasien Ditugaskan" description="Cari pasien untuk mencatat diagnosis awal atau pemeriksaan rutin." />
    <WorkPanel title="Penugasan aktif">
      <form className="work-filter" method="get"><Field name="q" label="Cari nama pasien" defaultValue={q} /><button className="button button-secondary">Cari</button></form>
      {!rows.length ? <DashboardEmpty>Belum ada pasien dengan penugasan aktif yang cocok.</DashboardEmpty> : <table className="dashboard-table work-table work-assigned-table">
        <thead><tr><th scope="col">Pasien</th><th scope="col">Diagnosis awal</th><th scope="col">Aksi</th></tr></thead>
        <tbody>{rows.map(row => {
          const shortcut = logShortcut(row.user.id, row);
          return <tr key={row.user.id}>
            <td><Link className="text-link" href={"/doctor/patients/" + row.user.id}>{row.user.name}</Link></td>
            <td>{!row.therapySessions[0] ? "Belum ada" : row.therapySessions[0].status === JournalStatus.FINALIZED ? "Final" : "Draf"}</td>
            <td><Link className="button button-sm button-secondary" href={shortcut.href}
              aria-label={shortcut.label + " untuk " + row.user.name}>{shortcut.label}</Link></td>
          </tr>;
        })}</tbody>
      </table>}
      <Pagination query={query} total={count} page={page} size={pageSize} />
    </WorkPanel>
  </div>;
}

function PatientRecordDate({ at, detail }: { at: Date; detail?: string }) {
  return <div className="patient-record-info">
    <time className="patient-record-date" dateTime={at.toISOString()}>{longDate(at)}</time>
    <span className="dashboard-meta">{formatTime(at)} WIB{detail && " · " + detail}</span>
  </div>;
}

function JournalStatusPill({ status }: { status: JournalStatus }) {
  const finalized = status === JournalStatus.FINALIZED;
  return <span className={"status-pill " + (finalized ? "status-finalized" : "status-draft")}>
    <span className="status-dot" aria-hidden="true" />{finalized ? "Final" : "Draf"}
  </span>;
}

function PatientRecordLink({ href, at, detail, status }: { href: string; at: Date; detail?: string; status: ReactNode }) {
  return <Link className="patient-record-row patient-record-link" href={href}>
    <PatientRecordDate at={at} detail={detail} />
    <div className="patient-record-actions">{status}<ChevronRight size={16} aria-hidden="true" /></div>
  </Link>;
}

export async function DoctorPatientDetails({ id, query }: { id: string; query: Query }) {
  const doctor = await requireUser(Role.DOCTOR);
  if (!idField.safeParse(id).success) notFound();
  const db = database();
  const patient = await db.patientProfile.findFirst({
    where: { userId: id, ...assignedPatient(doctor.id) }, select: { ...personName, ...logWorkflowSelect(doctor.id) },
  });
  if (!patient) notFound();
  const page = pageNumber(query);
  const where = { patientId: id, isInitialAssessment: false, patient: assignedPatient(doctor.id), OR: [{ doctorId: doctor.id }, { status: JournalStatus.FINALIZED }] };
  const [count, sessions, appointments] = await Promise.all([
    db.therapySession.count({ where }),
    db.therapySession.findMany({
      where, orderBy: [{ therapyAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
      select: { id: true, therapyAt: true, status: true, doctor: { select: personName } },
    }),
    db.appointment.findMany({
      where: { doctorId: doctor.id, patientId: id, patient: assignedPatient(doctor.id) }, orderBy: [{ startAt: "desc" }, { id: "desc" }], take: 5,
      select: { id: true, startAt: true, status: true, journals: { select: clinicalRecordLinkSelect, orderBy: { isInitialAssessment: "desc" } } },
    }),
  ]);
  const base = "/doctor/patients/" + id;
  const shortcut = logShortcut(id, patient);
  const diagnosis = patient.therapySessions[0];
  const diagnosisAction = diagnosisShortcut(id, patient);
  const canRecordRoutine = patient._count.therapySessions > 0;
  return <div className="dashboard-overview patient-details">
    <div className="patient-detail-header">
      <Link className="text-link patient-detail-back" href="/doctor/patients">
        <ChevronLeft size={16} aria-hidden="true" />Pasien Ditugaskan
      </Link>
      <DashboardHeading title={patient.user.name} description="Penugasan aktif" action={
        <div className="heading-quick-actions patient-detail-actions">
          {canRecordRoutine && <Link className="button button-primary" href={shortcut.href}>
            <ClipboardPlus size={16} aria-hidden="true" />{shortcut.label}
          </Link>}
          <Link className="button button-secondary" href={"/doctor/appointments/new?patient=" + id + "&date=" + dayKey(new Date())}>
            <CalendarPlus size={16} aria-hidden="true" />Buat jadwal
          </Link>
          <Link className="button button-secondary" href={base + "/progress"}>
            <Activity size={16} aria-hidden="true" />Perkembangan ROM
          </Link>
        </div>
      } />
    </div>
    <WorkPanel title={initialAssessmentTitle}>
      <div className="patient-record-row patient-diagnosis-summary">
        {diagnosis ? <PatientRecordDate at={diagnosis.therapyAt} /> : <p className="dashboard-meta">Diagnosis awal bahu belum tercatat.</p>}
        <div className="patient-record-actions">
          {diagnosis && <JournalStatusPill status={diagnosis.status} />}
          <Link className={"button " + (canRecordRoutine ? "button-secondary" : "button-primary")} href={diagnosisAction.href}>{diagnosisAction.label}</Link>
        </div>
      </div>
    </WorkPanel>
    <div className="dashboard-columns">
      <WorkPanel title={routineExamTitle}>
        {!sessions.length ? <DashboardEmpty>Belum ada pemeriksaan rutin.</DashboardEmpty>
          : <ul className="patient-record-list" role="list">
            {sessions.map(item => <li key={item.id}>
              <PatientRecordLink href={"/doctor/journals/" + item.id} at={item.therapyAt} detail={item.doctor.user.name}
                status={<JournalStatusPill status={item.status} />} />
            </li>)}
          </ul>}
        <Pagination query={query} page={page} size={pageSize} total={count} />
      </WorkPanel>
      <WorkPanel title="Jadwal terbaru">
        {!appointments.length ? <DashboardEmpty>Belum ada jadwal untuk pasien ini.</DashboardEmpty>
          : <ul className="patient-record-list" role="list">
            {appointments.map(item => {
              const links = appointmentRecordLinks(id, item.id, patient, item.journals, item.status === AppointmentStatus.SCHEDULED || item.status === AppointmentStatus.COMPLETED);
              return <li key={item.id}>
                <PatientRecordLink href={"/doctor/appointments/" + item.id} at={item.startAt} status={
                  <span className="status-pill" data-status={item.status}>
                    <span className="status-dot" aria-hidden="true" />{appointmentLabels[item.status]}
                  </span>
                } />
                {links.length > 0 && <div className="patient-appointment-actions">
                  {links.map(link => <Link key={link.href} className="text-link" href={link.href}>{link.label}</Link>)}
                </div>}
              </li>;
            })}
          </ul>}
      </WorkPanel>
    </div>
  </div>;
}
