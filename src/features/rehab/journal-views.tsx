import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppointmentStatus, JournalStatus, Prisma, Role } from "@prisma/client";
import { database } from "@/src/lib/db";
import { requireUser } from "@/src/features/auth/session";
import { DashboardEmpty, DashboardHeading } from "@/src/features/dashboard/sections";
import { assignedPatient, dayKey, first, formatDate, formatTime, idField, localInput, longDate, pageNumber, pageSize, personName, sessionMovements, type Query } from "./core";
import { appointmentLabels, clinicalNotes, formatSessionMovements, initialAssessmentTitle, logNotes, maxSymptomOnsetLength, maxTherapySpeedLength, methodLabels, modeLabels, movementLabels, shoulderIntakeNotes, sideLabels } from "./clinical-labels";
import { MeasurementFields } from "./journal-fields";
import { saveJournal } from "./journal-actions";
import { finalLogCount, logShortcut, logWorkflowSelect } from "./journal-flow";
import { Field, FieldNote, WorkForm } from "./work-form";
import { Pagination, WorkPanel } from "./view";

const fullJournal = {
  doctor: { select: personName }, patient: { select: { ...personName, _count: { select: finalLogCount } } }, movements: sessionMovements,
  measurements: { orderBy: [{ movement: "asc" }, { id: "asc" }] },
} satisfies Prisma.TherapySessionInclude;
type ClinicalJournal = Prisma.TherapySessionGetPayload<{ include: typeof fullJournal }>;

function JournalContents({ row, showMethods }: { row: ClinicalJournal; showMethods: boolean }) {
  return <>
    <WorkPanel title="Informasi sesi">
      <dl className="account-details work-form work-grid">
        <div><dt>Pasien</dt><dd>{row.patient.user.name}</dd></div>
        <div><dt>Dokter</dt><dd>{row.doctor.user.name}</dd></div>
        <div><dt>Tanggal sesi</dt><dd>{longDate(row.therapyAt)} · {formatTime(row.therapyAt)} WIB</dd></div>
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
    <WorkPanel title="Pengukuran ROM">
      {row.measurements.length ? <table className="dashboard-table work-table">
        <thead><tr><th scope="col">Gerakan / sisi</th><th scope="col">Nilai</th><th scope="col">{showMethods ? "Metode / mode" : "Mode"}</th></tr></thead>
        <tbody>{row.measurements.map(item => {
          const mode = item.mode ?? row.mode;
          return <tr key={item.id}>
            <td>{movementLabels[item.movement]}<span className="dashboard-meta">{sideLabels[item.shoulderSide]}</span></td>
            <td>{Number(item.degrees).toLocaleString("id-ID")}°</td>
            <td>{showMethods ? <>
              {methodLabels[item.method]}
              {item.methodNotes && <span className="dashboard-meta">{item.methodNotes}</span>}
              {mode && <span className="dashboard-meta">{modeLabels[mode]}</span>}
            </> : mode ? modeLabels[mode] : "—"}</td>
          </tr>;
        })}</tbody>
      </table> : <DashboardEmpty>Pengukuran ROM belum tercatat untuk sesi ini.</DashboardEmpty>}
    </WorkPanel>
    <WorkPanel title="Catatan dokter">
      <dl className="account-details work-form">
        {logNotes.filter(([field]) => row[field]).map(([field, label]) => <div key={field}><dt>{label}</dt><dd className="work-copy">{row[field]}</dd></div>)}
        {!logNotes.some(([field]) => row[field]) && <div><dd>Belum ada catatan yang diisi.</dd></div>}
      </dl>
    </WorkPanel>
  </>;
}

type Choice = { id: string; name: string };
type AppointmentOption = { id: string; startAt: Date };

function Editor({ row, patient, appointments, linked, isInitial }: {
  row?: ClinicalJournal;
  patient: Choice;
  appointments: AppointmentOption[];
  linked?: AppointmentOption;
  isInitial: boolean;
}) {
  const final = row?.status === JournalStatus.FINALIZED;
  const showIntakeFields = isInitial || shoulderIntakeNotes.some(([field]) => row?.[field]);
  const hasTherapyData = Boolean(row?.mode || row?.durationMinutes != null || row?.speed || row?.movements.length || row?.measurements.length);
  const [onset, ...intakeTextFields] = shoulderIntakeNotes;
  const therapyFields = <>
    <Field as="select" name="mode" label="Mode terapi" required={!isInitial} defaultValue={row?.mode ?? ""}>
      <option value="">Pilih mode</option>{Object.entries(modeLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
    </Field>
    <Field name="durationMinutes" label="Durasi (menit)" type="number" min={0} defaultValue={row?.durationMinutes ?? ""} />
    <Field name="speed" label="Kecepatan" placeholder="Nilai dan satuan atau tingkat" maxLength={maxTherapySpeedLength} defaultValue={row?.speed ?? ""} />
  </>;
  const movementFields = <fieldset className="work-movement-choices">
    <legend>Jenis gerakan</legend>
    <div className="work-movement-options">
      {Object.entries(movementLabels).map(([movement, label]) => {
        const id = "session-movement-" + movement;
        return <div className="checkbox-row" key={movement}>
          <input type="checkbox" name="movements" id={id} value={movement} defaultChecked={row?.movements.some(item => item.movement === movement)} />
          <label htmlFor={id}>{label}</label>
        </div>;
      })}
    </div>
    <FieldNote name="movements" />
  </fieldset>;
  const romFields = <section className="work-subsection">
    <h3>Pengukuran ROM</h3>
    <MeasurementFields initial={row?.measurements.map(item => ({
      movement: item.movement, shoulderSide: item.shoulderSide, method: item.method,
      degrees: item.degrees.toString(), mode: item.mode ?? "", methodNotes: item.methodNotes ?? "",
    })) ?? []} />
  </section>;
  return <WorkForm action={saveJournal} className="work-form" key={row?.updatedAt.toISOString() ?? "new"}>
    <input type="hidden" name="id" value={row?.id ?? ""} /><input type="hidden" name="stamp" value={row?.updatedAt.toISOString() ?? ""} />
    <input type="hidden" name="patientId" value={patient.id} />
    <input type="hidden" name="isInitial" value={String(isInitial)} />
    <section className="work-subsection">
      <h3>{isInitial ? "Informasi pemeriksaan" : "Informasi sesi"}</h3>
      <div className="work-grid">
        <Field name="patientName" label="Pasien" value={patient.name} readOnly />
        {final ? <input type="hidden" name="appointmentId" value={row.appointmentId ?? ""} />
          : linked ? <>
            <input type="hidden" name="appointmentId" value={linked.id} />
            <Field name="appointmentSummary" label="Jadwal terkait" value={longDate(linked.startAt) + " · " + formatTime(linked.startAt) + " WIB"} readOnly />
          </> : <Field as="select" name="appointmentId" label="Jadwal terkait" defaultValue={row?.appointmentId ?? ""}>
            <option value="">Sesi tanpa jadwal</option>{appointments.map(item => <option key={item.id} value={item.id}>{longDate(item.startAt)} · {formatTime(item.startAt)} WIB</option>)}
          </Field>}
        <Field name="therapyAt" label={isInitial ? "Tanggal dan jam pemeriksaan (WIB)" : "Tanggal dan jam sesi (WIB)"} type="datetime-local" required defaultValue={localInput(row?.therapyAt ?? linked?.startAt ?? new Date())} />
        <Field as="select" name="shoulderSide" label="Sisi bahu" required={isInitial} defaultValue={row?.shoulderSide ?? ""}>
          <option value="">Pilih sisi</option>{Object.entries(sideLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </Field>
        {!isInitial && therapyFields}
      </div>
      {!isInitial && movementFields}
    </section>
    <section className="work-subsection">
      <h3>{isInitial ? "Keluhan bahu dan temuan pemeriksaan" : "Keluhan dan hasil pemeriksaan"}</h3>
      <Field as="textarea" name="chiefComplaint" label={isInitial ? "Keluhan utama pada bahu" : "Keluhan utama pasien"} required={isInitial} rows={3} maxLength={4000} defaultValue={row?.chiefComplaint ?? ""} />
      {showIntakeFields && <>
        <Field name={onset[0]} label={onset[1]} maxLength={maxSymptomOnsetLength} defaultValue={row?.[onset[0]] ?? ""} />
        {intakeTextFields.map(([field, label]) => <Field as="textarea" key={field} name={field} label={label} rows={2} maxLength={4000} defaultValue={row?.[field] ?? ""} />)}
      </>}
      <Field as="textarea" name="initialCondition" label={isInitial ? "Temuan pemeriksaan bahu" : "Kondisi awal dan hasil pemeriksaan"} required={isInitial} rows={3} maxLength={4000} defaultValue={row?.initialCondition ?? ""} />
      <div className="work-grid">
        <Field name="painScore" label="Skor nyeri (opsional)" type="number" min={0} max={255} defaultValue={row?.painScore ?? ""} />
        <Field name="painScaleMaximum" label="Skala maksimum" type="number" min={1} max={255} defaultValue={row?.painScaleMaximum ?? ""} />
      </div>
    </section>
    {!isInitial && romFields}
    <section className="work-subsection">
      <h3>{isInitial ? "Penilaian awal dokter" : "Penilaian atau diagnosis"}</h3>
      {clinicalNotes.slice(2, 5).map(([field, label]) => <Field as="textarea" key={field} name={field} label={label} required={isInitial && field === "assessment"} rows={3} maxLength={4000} defaultValue={row?.[field] ?? ""} />)}
    </section>
    <section className="work-subsection">
      <h3>Tindak lanjut</h3>
      {clinicalNotes.slice(5).map(([field, label]) => <Field as="textarea" key={field} name={field} label={label} required={isInitial && field === "followUpPlan"} rows={3} maxLength={4000} defaultValue={row?.[field] ?? ""} />)}
      {final ? <Field as="textarea" name="reason" label="Alasan koreksi" required rows={3} maxLength={2000} /> : <input type="hidden" name="reason" value="" />}
    </section>
    {isInitial && <details className="work-intake-options" open={hasTherapyData || undefined}>
      <summary className="text-link">Data terapi dan pengukuran ROM (opsional)</summary>
      <div className="work-subsection">
        <div className="work-grid">{therapyFields}</div>
        {movementFields}
        {romFields}
      </div>
    </details>}
    {final
      ? <button type="submit" name="intent" value="amend" className="button button-primary" data-confirm="Simpan koreksi? Isi sebelumnya akan tersimpan dalam riwayat versi.">Simpan koreksi</button>
      : <div className="button-row">
        <button type="submit" name="intent" value="draft" className="button button-secondary">Simpan draf</button>
        <button type="submit" name="intent" value="finalize" className="button button-primary"
          data-confirm={isInitial ? "Finalisasi pemeriksaan awal? Hasilnya akan tersedia di riwayat pasien." : "Finalisasi log terapi? Pasien akan dapat membaca hasil sesi ini."}>
          {isInitial ? "Finalisasi pemeriksaan awal" : "Finalisasi log terapi"}
        </button>
      </div>}
  </WorkForm>;
}

async function availableAppointments(doctorId: string, patientId: string, current?: string | null) {
  return database().appointment.findMany({
    where: { doctorId, patientId, OR: [{ journal: null }, ...(current ? [{ id: current }] : [])] },
    orderBy: [{ startAt: "desc" }, { id: "desc" }], select: { id: true, startAt: true },
  });
}

export async function NewJournal({ query }: { query: Query }) {
  const doctor = await requireUser(Role.DOCTOR);
  const db = database();
  const patientId = first(query.patient);
  const appointmentId = first(query.appointment);
  const scope = assignedPatient(doctor.id);
  if (!patientId) {
    if (appointmentId) notFound();
    const patients = await db.patientProfile.findMany({ where: scope, select: personName, orderBy: { user: { name: "asc" } } });
    return <div className="dashboard-overview">
      <DashboardHeading title="Buat Log Terapi" description="Pilih pasien untuk membuka pemeriksaan awal atau mencatat sesi berikutnya." />
      <WorkPanel title="Pasien ditugaskan">
        {patients.length ? <form method="get" className="work-form">
          <Field as="select" name="patient" label="Pasien" required defaultValue="">
            <option value="">Pilih pasien</option>{patients.map(({ user }) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </Field>
          <div className="button-row"><button className="button button-primary">Lanjutkan</button></div>
        </form> : <DashboardEmpty>Administrator perlu membuat penugasan aktif terlebih dahulu.</DashboardEmpty>}
      </WorkPanel>
    </div>;
  }
  if (!idField.safeParse(patientId).success) notFound();
  const patient = await db.patientProfile.findFirst({
    where: { userId: patientId, ...scope }, select: { ...personName, ...logWorkflowSelect(doctor.id) },
  });
  if (!patient) notFound();
  const isInitial = patient._count.therapySessions === 0;
  const draft = isInitial ? patient.therapySessions[0] : undefined;
  const appointments = await availableAppointments(doctor.id, patientId, draft?.appointmentId);
  const appointment = appointments.find(item => item.id === appointmentId);
  if (appointmentId && !appointment) notFound();
  if (draft) redirect("/doctor/journals/" + draft.id);
  return <div className="dashboard-overview">
    <DashboardHeading title={isInitial ? initialAssessmentTitle : "Log Terapi Baru"}
      description={isInitial ? "Catat keluhan bahu, temuan pemeriksaan, dan penilaian dokter sebelum mencatat progres terapi." : "Catat hasil sesi dan perkembangan pasien."}
      action={<Link className="button button-secondary" href={appointment ? "/doctor/appointments/" + appointment.id : "/doctor/patients"}>{appointment ? "Kembali ke jadwal" : "Kembali ke daftar pasien"}</Link>} />
    <WorkPanel title={(isInitial ? "Pemeriksaan" : "Catatan sesi") + " · " + patient.user.name}>
      <Editor patient={patient.user} appointments={appointments} linked={appointment} isInitial={isInitial} />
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
  const isInitial = editableDraft ? row.patient._count.therapySessions === 0 : row.isInitialAssessment;
  const title = isInitial ? initialAssessmentTitle : "Log Terapi";
  const revisions = own && row.status === JournalStatus.FINALIZED ? await database().journalRevision.findMany({
    where: { sessionId: id, session: { doctorId: actor.id, patient: assignedPatient(actor.id) } },
    orderBy: { version: "desc" }, select: { id: true, previousVersion: true, version: true, reason: true, createdAt: true, author: { select: personName } },
  }) : [];
  return <div className="dashboard-overview">
    <DashboardHeading title={editableDraft ? "Draf " + title : title} description={row.patient.user.name + " · " + longDate(row.therapyAt)}
      action={<div className="button-row">
        <Link className="button button-secondary" href={audience === Role.PATIENT ? "/patient/history" : "/doctor/patients/" + row.patientId}>Kembali</Link>
        {audience === Role.DOCTOR && isInitial && !editableDraft &&
          <Link className="button button-primary" href={"/doctor/journals/new?patient=" + row.patientId}>Buat log terapi</Link>}
      </div>} />
    {editableDraft
      ? <WorkPanel title="Lanjutkan draf"><Editor row={row} patient={row.patient.user} isInitial={isInitial} appointments={await availableAppointments(actor.id, row.patientId, row.appointmentId)} /></WorkPanel>
      : <JournalContents row={row} showMethods={audience === Role.DOCTOR} />}
    {own && !editableDraft && <WorkPanel title="Koreksi dan riwayat versi">
      <details className="work-form"><summary className="text-link">{isInitial ? "Koreksi pemeriksaan awal" : "Koreksi log terapi final"}</summary>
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
  const where = { doctorId: doctor.id, patient: assignedPatient(doctor.id),
    status: filter === JournalStatus.DRAFT || filter === JournalStatus.FINALIZED ? filter : undefined };
  const [count, rows] = await Promise.all([
    db.therapySession.count({ where }),
    db.therapySession.findMany({
      where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
      select: { id: true, therapyAt: true, status: true, isInitialAssessment: true, patient: { select: personName } },
    }),
  ]);
  return <div className="dashboard-overview">
    <DashboardHeading title="Log Terapi" description="Kelola draf dan log terapi final pasien yang ditugaskan."
      action={<Link className="button button-primary" href="/doctor/journals/new">Buat log terapi</Link>} />
    <WorkPanel title="Daftar log terapi">
      <form className="work-filter" method="get">
        <Field as="select" name="status" label="Status" defaultValue={filter}><option value="">Semua</option><option value="DRAFT">Draf</option><option value="FINALIZED">Final</option></Field>
        <button className="button button-secondary">Terapkan</button>
      </form>
      {!rows.length ? <DashboardEmpty>Belum ada log terapi dalam daftar ini.</DashboardEmpty> : <table className="dashboard-table">
        <thead><tr><th scope="col">Pasien</th><th scope="col">Tanggal sesi</th><th scope="col">Status</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td><Link className="text-link" href={"/doctor/journals/" + row.id}>{row.patient.user.name}</Link>
            {row.isInitialAssessment && <span className="dashboard-meta">{initialAssessmentTitle}</span>}</td>
          <td>{formatDate(row.therapyAt)}</td><td>{row.status === JournalStatus.DRAFT ? "Draf" : "Final"}</td>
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
    <DashboardHeading title="Pasien Ditugaskan" description="Cari pasien untuk mencatat pemeriksaan awal atau progres terapi." />
    <WorkPanel title="Penugasan aktif">
      <form className="work-filter" method="get"><Field name="q" label="Cari nama pasien" defaultValue={q} /><button className="button button-secondary">Cari</button></form>
      {!rows.length ? <DashboardEmpty>Belum ada pasien dengan penugasan aktif yang cocok.</DashboardEmpty> : <table className="dashboard-table work-table work-assigned-table">
        <thead><tr><th scope="col">Pasien</th><th scope="col">Log terapi final</th><th scope="col">Aksi</th></tr></thead>
        <tbody>{rows.map(row => {
          const shortcut = logShortcut(row.user.id, row);
          return <tr key={row.user.id}>
            <td><Link className="text-link" href={"/doctor/patients/" + row.user.id}>{row.user.name}</Link></td>
            <td>{row._count.therapySessions || "Belum ada"}</td>
            <td><Link className="button button-sm button-secondary" href={shortcut.href}
              aria-label={shortcut.label + " untuk " + row.user.name}>{shortcut.label}</Link></td>
          </tr>;
        })}</tbody>
      </table>}
      <Pagination query={query} total={count} page={page} size={pageSize} />
    </WorkPanel>
  </div>;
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
  const where = { patientId: id, patient: assignedPatient(doctor.id), OR: [{ doctorId: doctor.id }, { status: JournalStatus.FINALIZED }] };
  const [count, sessions, appointments] = await Promise.all([
    db.therapySession.count({ where }),
    db.therapySession.findMany({
      where, orderBy: [{ therapyAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
      select: { id: true, therapyAt: true, status: true, isInitialAssessment: true, doctor: { select: personName } },
    }),
    db.appointment.findMany({
      where: { doctorId: doctor.id, patientId: id, patient: assignedPatient(doctor.id) }, orderBy: [{ startAt: "desc" }, { id: "desc" }], take: 5,
      select: { id: true, startAt: true, status: true, journal: { select: { id: true, status: true } } },
    }),
  ]);
  const base = "/doctor/patients/" + id;
  const shortcut = logShortcut(id, patient);
  return <div className="dashboard-overview">
    <DashboardHeading title={patient.user.name} description="Pasien dalam penugasan aktif."
      action={<Link className="button button-primary" href={shortcut.href}>{shortcut.label}</Link>} />
    <div className="button-row">
      <Link className="button button-secondary" href={"/doctor/appointments/new?patient=" + id + "&date=" + dayKey(new Date())}>Buat jadwal</Link>
      <Link className="button button-secondary" href={base + "/progress"}>Perkembangan ROM</Link>
    </div>
    <div className="dashboard-columns">
      <WorkPanel title="Riwayat sesi">
        {!sessions.length ? <DashboardEmpty>Belum ada riwayat. Mulai pemeriksaan awal untuk mencatat keluhan bahu dan penilaian dokter.</DashboardEmpty>
          : <ul className="dashboard-list">{sessions.map(item => <li key={item.id}>
            <Link className="text-link" href={"/doctor/journals/" + item.id}>{longDate(item.therapyAt)}</Link>
            <span className="dashboard-meta">{item.isInitialAssessment ? initialAssessmentTitle + " · " : ""}{item.doctor.user.name} · {item.status === JournalStatus.FINALIZED ? "Final" : "Draf"}</span>
          </li>)}</ul>}
        <Pagination query={query} page={page} size={pageSize} total={count} />
      </WorkPanel>
      <WorkPanel title="Jadwal terbaru">
        {!appointments.length ? <DashboardEmpty>Belum ada jadwal untuk pasien ini.</DashboardEmpty>
          : <ul className="dashboard-list">{appointments.map(item => <li key={item.id}>
            <Link className="text-link" href={"/doctor/appointments/" + item.id}>{longDate(item.startAt)}</Link>
            <span className="dashboard-meta">{formatTime(item.startAt)} WIB · {appointmentLabels[item.status]}</span>
            {item.journal ? <Link className="text-link" href={"/doctor/journals/" + item.journal.id}>{item.journal.status === JournalStatus.DRAFT ? "Lanjutkan draf" : "Baca log terapi final"}</Link>
              : (item.status === AppointmentStatus.SCHEDULED || item.status === AppointmentStatus.COMPLETED) &&
              <Link className="text-link" href={"/doctor/journals/new?patient=" + id + "&appointment=" + item.id}>Mulai pemeriksaan dari jadwal</Link>}
          </li>)}</ul>}
      </WorkPanel>
    </div>
  </div>;
}
