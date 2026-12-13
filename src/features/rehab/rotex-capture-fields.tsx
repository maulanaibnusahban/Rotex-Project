"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { modeLabels, movementLabels, rotexAngleDetails, sideLabels } from "./clinical-labels";
import type { RotexReceiveEvent, RotexResult, RotexScope } from "./rotex-protocol";
import { Field, FieldNote } from "./work-form";

type Preview = Extract<RotexReceiveEvent, { type: "result" }>;
const statusLabels = {
  idle: "Penerimaan berhenti.",
  connecting: "Menghubungkan ke broker ROTEX…",
  ready: "Terhubung. Minta operator menekan EC11 setelah pengujian selesai.",
  reconnecting: "Koneksi terputus. Menyambungkan kembali…",
};
const captureTime = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

function resultAngles(result: RotexResult) {
  return rotexAngleDetails({ mode: result.mode, targetAngle: result.target_angle, actualAngle: result.actual_angle, finalAngle: result.final_angle });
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
  const [notice, setNotice] = useState<"duplicate" | "conflict" | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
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
    if (!enabled || !movement || active.current || preview || confirmed.length >= limit) return;
    const controller = new AbortController();
    active.current = controller;
    setStatus("connecting");
    setInvalid(false);
    setError("");
    setNotice(null);
    try {
      const response = await fetch("/api/rotex/receive", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...scope, movement, seenResultIds: Array.from(seenResultIds.current).slice(-64) }), signal: controller.signal,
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
              case "duplicate": setNotice(current => current === "conflict" ? current : "duplicate"); break;
              case "conflict": setNotice("conflict"); break;
              case "error": setError(event.message); complete = true; break;
              case "result":
                complete = true;
                if (seenResultIds.current.has(event.result.id)) break;
                seenResultIds.current.add(event.result.id);
                setPreview(event);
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

  return <section className="work-subsection" aria-label="Hasil uji">
    <h3>Hasil uji</h3>
    <div className="work-grid work-exam-fields">
      <Field as="select" name="resultMode" label="Mode pencatatan hasil uji" value={recordingMode} onChange={event => {
        stop();
        setPreview(null);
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
        disabled={status !== "idle" || Boolean(preview)} onChange={event => setMovement(event.target.value)}>
        <option value="">Pilih gerakan</option>
        {Object.entries(movementLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </Field>
      <p role="status" className="dashboard-meta">{preview ? "Hasil diterima. Periksa data sebelum mengonfirmasi." : movement ? statusLabels[status] : "Pilih gerakan sebelum mulai menunggu hasil."}</p>
      {invalid && <p role="status" className="dashboard-meta">Pesan di luar spesifikasi ROTEX diabaikan. Menunggu hasil yang valid.</p>}
      {notice && <p role="status" className="dashboard-meta">{notice === "conflict"
        ? "ID hasil yang sama berisi data berbeda. Hasil pertama dipertahankan."
        : "Kiriman ulang terdeteksi. Menunggu pengukuran baru."}</p>}
      {error && <p role="alert" className="feedback feedback-error">{error}</p>}
      {!preview && <div className="button-row">
        {status === "idle"
          ? <button type="button" className="button button-secondary" onClick={start} disabled={!movement || confirmed.length >= limit}>Mulai menunggu</button>
          : <button type="button" className="button button-secondary" onClick={stop}>Berhenti menerima</button>}
      </div>}
      {status === "idle" && confirmed.length >= limit && <p className="dashboard-meta">Simpan draf untuk menerima hasil berikutnya.</p>}
      {preview && <div className="work-measurement">
        <dl className="account-details work-grid">
          <div><dt>Gerakan</dt><dd>{movementLabels[preview.movement]}</dd></div>
          <div><dt>Mode terapi</dt><dd>{modeLabels[preview.result.mode]}</dd></div>
          <div><dt>Sisi bahu</dt><dd>{sideLabels[preview.result.arm]}</dd></div>
          {resultAngles(preview.result).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          <div><dt>Diterima</dt><dd>{captureTime.format(new Date(preview.result.receivedAt))} WIB</dd></div>
        </dl>
        <p className="dashboard-meta">Cocokkan hasil dengan pengujian pasien pada formulir ini. Alat tidak mengirim identitas pasien atau sesi.</p>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={() => {
            setConfirmed(current => current.some(item => item.result.id === preview.result.id) ? current : [...current, preview]);
            setPreview(null);
            setMovement("");
          }}>Konfirmasi hasil</button>
          <button type="button" className="button button-secondary" onClick={() => setPreview(null)}>Abaikan hasil</button>
        </div>
      </div>}
    </>)}
    <FieldNote name="rotexReceipt" />
    {confirmed.length > 0 && <>
      <p className="dashboard-meta">Hasil yang dikonfirmasi akan tercatat saat pemeriksaan disimpan.</p>
      <ul className="dashboard-list">
        {confirmed.map(({ receipt, movement: resultMovement, result }) => <li key={result.id}>
          <input type="hidden" name="rotexReceipt" value={receipt} />
          <strong>{movementLabels[resultMovement]} · {sideLabels[result.arm]} · {modeLabels[result.mode]}</strong>
          <span className="dashboard-meta">{resultAngles(result).map(({ label, value }) => label + " " + value).join(" · ")}</span>
          <button type="button" className="text-link" aria-label={`Hapus hasil ${sideLabels[result.arm]} pukul ${new Date(result.receivedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" })}`} onClick={() => {
            setConfirmed(current => current.filter(item => item.result.id !== result.id));
          }}>Hapus dari isian</button>
        </li>)}
      </ul>
    </>}
  </section>;
}
