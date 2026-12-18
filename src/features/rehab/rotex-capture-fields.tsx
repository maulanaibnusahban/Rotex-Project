"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { groupRotexCheckpoints, modeLabels, movementLabels, rotexAngleDetails, rotexSpeedDetails, rotexStatusLabels, sideLabels } from "./clinical-labels";
import type { RotexReceiveEvent, RotexResult, RotexScope } from "./rotex-protocol";
import { Field, FieldNote } from "./work-form";

type Preview = Extract<RotexReceiveEvent, { type: "result" }>;
const statusLabels = {
  idle: "Penerimaan berhenti.",
  connecting: "Menghubungkan ke broker ROTEX…",
  ready: "Terhubung. Minta operator mengirim hasil melalui EC11.",
  paused: "Hasil sementara diterima. Terhubung dan menunggu hasil lanjutan dari sesi ini.",
  reconnecting: "Koneksi terputus. Menyambungkan kembali…",
};
const noticeLabels = {
  duplicate: "Kiriman ulang terdeteksi. Menunggu pengukuran baru.",
  conflict: "ID hasil yang sama berisi data berbeda. Hasil pertama dipertahankan.",
  "other-session": "Hasil dari sesi perangkat lain diabaikan. Penerimaan tetap berjalan.",
};
const captureTime = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

function resultDetails(result: RotexResult) {
  return [
    ...rotexAngleDetails({ mode: result.mode, targetAngle: result.target_angle, actualAngle: result.actual_angle, finalAngle: result.final_angle }),
    ...rotexSpeedDetails({ speedLevel: result.speed_level, selectedSpeedLevel: result.selected_speed_level }),
  ];
}

export function RotexCaptureFields({ scope, enabled, limit, manual, therapyModeField }: {
  scope: RotexScope;
  enabled: boolean;
  limit: number;
  manual: ReactNode;
  therapyModeField: ReactNode;
}) {
  const [recordingMode, setRecordingMode] = useState("manual");
  const [movement, setMovement] = useState("");
  const [status, setStatus] = useState<keyof typeof statusLabels>("idle");
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [notice, setNotice] = useState<keyof typeof noticeLabels | null>(null);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [confirmed, setConfirmed] = useState<Preview[]>([]);
  const active = useRef<AbortController | null>(null);
  const seenResultIds = useRef(new Set<string>());

  useEffect(() => {
    const abort = () => active.current?.abort();
    window.addEventListener("pagehide", abort);
    return () => {
      window.removeEventListener("pagehide", abort);
      abort();
    };
  }, []);

  function stop() {
    active.current?.abort();
    active.current = null;
    setStatus("idle");
    setInvalid(false);
    setError("");
    setNotice(null);
  }

  async function start() {
    if (!enabled || !movement || active.current || previews.length || confirmed.length >= limit) return;
    const remainingResults = limit - confirmed.length;
    const controller = new AbortController();
    active.current = controller;
    setStatus("connecting");
    setInvalid(false);
    setError("");
    setNotice(null);
    try {
      const response = await fetch("/api/rotex/receive", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...scope, movement, remainingResults, seenResultIds: Array.from(seenResultIds.current).slice(-64) }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const failure: { message?: string } | null = await response.json().catch(() => null);
        if (!controller.signal.aborted) setError(failure?.message ?? "Penerimaan ROTEX belum bisa dimulai.");
        return;
      }
      if (!response.body) throw new Error("Koneksi ke server ROTEX tidak tersedia.");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffered = "";
      let complete = false;
      let receivedCount = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || controller.signal.aborted) break;
          const lines = (buffered + value).split("\n");
          buffered = lines.pop() ?? "";
          for (const line of lines) {
            if (!line) continue;
            const event = JSON.parse(line) as RotexReceiveEvent;
            switch (event.type) {
              case "ready": setInvalid(false); setStatus("ready"); break;
              case "connecting":
              case "reconnecting": setStatus(event.type); break;
              case "invalid": setInvalid(true); break;
              case "duplicate":
              case "other-session": {
                const messageType = event.type;
                setNotice(current => current === "conflict" ? current : messageType);
                break;
              }
              case "conflict": setNotice("conflict"); break;
              case "error": setError(event.message); complete = true; break;
              case "result":
                if (seenResultIds.current.has(event.result.id)) break;
                seenResultIds.current.add(event.result.id);
                receivedCount++;
                complete = event.result.status !== "PAUSED" || receivedCount >= remainingResults;
                if (!complete) setStatus("paused");
                setPreviews(current => [...current, event]);
                setNotice(null);
                setInvalid(false);
                break;
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!complete && !controller.signal.aborted) setError("Koneksi ke server terputus. Mulai menunggu lagi.");
    } catch {
      if (!controller.signal.aborted) setError("Penerimaan ROTEX terputus. Mulai menunggu lagi.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setStatus("idle");
        setInvalid(false);
      }
    }
  }

  const speedSessions = groupRotexCheckpoints([...previews, ...confirmed].map(({ result }) => ({
    id: result.id, deviceId: null, firmwareSessionId: result.session_id, receivedAt: result.receivedAt,
    speedLevel: result.speed_level, selectedSpeedLevel: result.selected_speed_level,
  })).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)));

  return <section className="work-subsection" aria-label="Hasil uji">
    <h3>Hasil uji</h3>
    <div className="work-grid work-exam-fields">
      <Field as="select" name="resultMode" label="Mode pencatatan hasil uji" value={recordingMode} onChange={event => {
        stop();
        setPreviews([]);
        setRecordingMode(event.target.value);
      }}>
        <option value="manual">Manual</option>
        <option value="rotex">ROTEX</option>
      </Field>
      {therapyModeField}
    </div>
    <input type="hidden" name="rotexSessionId" value={scope.sessionId} />
    <FieldNote name="measurements" />
    <div hidden={recordingMode !== "manual"}>{manual}</div>
    {recordingMode === "rotex" && (!enabled ? <p role="status" className="dashboard-meta">Penerimaan ROTEX belum dikonfigurasi.</p> : <>
      <Field as="select" name="rotexMovementChoice" label="Jenis gerakan yang diuji" value={movement}
        disabled={status !== "idle" || previews.length > 0} onChange={event => setMovement(event.target.value)}>
        <option value="">Pilih gerakan</option>
        {Object.entries(movementLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </Field>
      <p role="status" className="dashboard-meta">{status !== "idle" ? statusLabels[status] : previews.length > 0
        ? "Periksa hasil yang diterima sebelum mengonfirmasi." : movement ? statusLabels.idle : "Pilih gerakan sebelum mulai menunggu hasil."}</p>
      {invalid && <p role="status" className="dashboard-meta">Pesan di luar spesifikasi ROTEX diabaikan. Menunggu hasil yang valid.</p>}
      {notice && <p role="status" className="dashboard-meta">{noticeLabels[notice]}</p>}
      {error && <p role="alert" className="feedback feedback-error">{error}</p>}
      {(status !== "idle" || !previews.length) && <div className="button-row">
        {status === "idle"
          ? <button type="button" className="button button-secondary" onClick={start} disabled={!movement || confirmed.length >= limit}>Mulai menunggu</button>
          : <button type="button" className="button button-secondary" onClick={stop}>Berhenti menerima</button>}
      </div>}
      {status === "idle" && confirmed.length >= limit && <p className="dashboard-meta">Simpan draf untuk menerima hasil berikutnya.</p>}
      {speedSessions.map(({ key, rows, speedSequence }) => rows.length > 1 && speedSequence &&
        <p key={key} className="dashboard-meta">Urutan level nominal sesi ROTEX {speedSequence}</p>)}
      {previews.map(preview => <div className="work-measurement" key={preview.result.id}>
        <dl className="account-details work-grid">
          <div><dt>Gerakan</dt><dd>{movementLabels[preview.movement]}</dd></div>
          <div><dt>Mode terapi</dt><dd>{modeLabels[preview.result.mode]}</dd></div>
          <div><dt>Sisi bahu</dt><dd>{sideLabels[preview.result.arm]}</dd></div>
          {preview.result.status && <div><dt>Status pengukuran</dt><dd>{rotexStatusLabels[preview.result.status]}</dd></div>}
          {preview.result.stop_reason && <div><dt>Alasan berhenti</dt><dd>{preview.result.stop_reason}</dd></div>}
          {resultDetails(preview.result).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          <div><dt>Diterima</dt><dd>{captureTime.format(new Date(preview.result.receivedAt))} WIB</dd></div>
        </dl>
        <p className="dashboard-meta">Cocokkan hasil dengan pengujian pasien pada formulir ini.</p>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={() => {
            setConfirmed(current => current.some(item => item.result.id === preview.result.id) ? current : [...current, preview]);
            setPreviews(current => current.filter(item => item.result.id !== preview.result.id));
            if (!active.current && previews.length === 1) setMovement("");
          }}>Konfirmasi hasil</button>
          <button type="button" className="button button-secondary" onClick={() => {
            setPreviews(current => current.filter(item => item.result.id !== preview.result.id));
          }}>Abaikan hasil</button>
        </div>
      </div>)}
    </>)}
    <FieldNote name="rotexReceipt" />
    {confirmed.length > 0 && <>
      <p className="dashboard-meta">Hasil yang dikonfirmasi akan tercatat saat pemeriksaan disimpan.</p>
      <ul className="dashboard-list">
        {confirmed.map(({ receipt, movement: resultMovement, result }) => <li key={result.id}>
          <input type="hidden" name="rotexReceipt" value={receipt} />
          <strong>{movementLabels[resultMovement]} · {sideLabels[result.arm]} · {modeLabels[result.mode]}{result.status && ` · ${rotexStatusLabels[result.status]}`}</strong>
          <span className="dashboard-meta">{resultDetails(result).map(({ label, value }) => label + " " + value).join(" · ")}</span>
          <button type="button" className="text-link" aria-label={`Hapus hasil ${sideLabels[result.arm]} pukul ${new Date(result.receivedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" })}`} onClick={() => {
            setConfirmed(current => current.filter(item => item.result.id !== result.id));
          }}>Hapus dari isian</button>
        </li>)}
      </ul>
    </>}
  </section>;
}
