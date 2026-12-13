"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { WorkFormState } from "./core";

type Action = (state: WorkFormState, input: FormData) => Promise<WorkFormState>;
type ConfirmationRequest = { data: FormData; title: string; description?: string; label: string };
const Fields = createContext<WorkFormState["errors"]>(undefined);

export function FieldNote({ name }: { name: string }) {
  const error = useContext(Fields)?.[name]?.[0];
  return error ? <p className="field-error" role="alert">{error}</p> : null;
}

export function WorkForm({ action, children, className, confirmation, id }: {
  action: Action;
  children: ReactNode;
  className?: string;
  confirmation?: string;
  id?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  const [request, setRequest] = useState<ConfirmationRequest | null>(null);
  const [edited, setEdited] = useState<{ validation: WorkFormState; names: string[] }>();
  const errors = edited?.validation === state && state.errors
    ? Object.fromEntries(Object.entries(state.errors).filter(([name]) => !edited.names.includes(name)))
    : state.errors;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = titleId + "-description";

  useEffect(() => {
    if (request && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [request]);

  return <>
    <form id={id} className={className} action={dispatch} noValidate onChange={(event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement || input instanceof HTMLTextAreaElement)) return;
      const { name } = input;
      if (!errors?.[name]?.length) return;
      setEdited(previous => ({ validation: state, names: previous?.validation === state ? [...previous.names, name] : [name] }));
    }} onSubmit={(event) => {
      event.preventDefault();
      if (pending || request) return;
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const intent = submitter instanceof HTMLButtonElement ? submitter.value : "";
      const data = new FormData(event.currentTarget, submitter);
      if (intent && !data.has("intent")) data.set("intent", intent);

      const prompt = submitter?.getAttribute("data-confirm") ?? confirmation;
      if (prompt) {
        const title = submitter?.getAttribute("data-confirm-title");
        setRequest({
          data, title: title || prompt, description: title ? prompt : undefined,
          label: submitter?.getAttribute("data-confirm-label") || submitter?.textContent?.trim() || "Lanjutkan",
        });
        return;
      }
      startTransition(() => dispatch(data));
    }}>
      {state.message && <p role={state.success ? "status" : "alert"} className={"feedback " + (state.success ? "feedback-success" : "feedback-error")}>{state.message}</p>}
      {Object.values(errors ?? {}).some(messages => messages?.length) && <p role="alert" className="feedback feedback-error">Periksa isian yang ditandai sebelum melanjutkan.</p>}
      <Fields.Provider value={errors}>
        <fieldset disabled={pending} className="work-fields">{children}</fieldset>
      </Fields.Provider>
      {pending && <p role="status" className="dashboard-meta">Menyimpan perubahan…</p>}
    </form>
    {request && <dialog ref={dialog} className="work-confirm-dialog" aria-labelledby={titleId}
      aria-describedby={request.description ? descriptionId : undefined} onClose={() => setRequest(null)}>
      <h2 id={titleId}>{request.title}</h2>
      {request.description && <p id={descriptionId}>{request.description}</p>}
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>Batal</button>
        <button type="button" className="button button-primary" onClick={() => {
          dialog.current?.close();
          startTransition(() => dispatch(request.data));
        }}>{request.label}</button>
      </div>
    </dialog>}
  </>;
}

type FieldProps =
  | ({ as?: "input" } & ComponentProps<"input">)
  | ({ as: "textarea" } & ComponentProps<"textarea">)
  | ({ as: "select" } & ComponentProps<"select">);

export function Field({ label, ...props }: FieldProps & { label: string; name: string }) {
  const errors = useContext(Fields);
  const { as, ...attrs } = props;
  const error = errors?.[props.name]?.[0];
  const id = attrs.id ?? attrs.name;
  const accessibility = { id, "aria-invalid": Boolean(error), "aria-describedby": error ? id + "-error" : undefined };
  return <div className="field work-field">
    <label htmlFor={id}>{label}{attrs.required && <span aria-hidden="true"> *</span>}</label>
    {as === "select" ? <select {...attrs as ComponentProps<"select">} {...accessibility} />
      : as === "textarea" ? <textarea {...attrs as ComponentProps<"textarea">} {...accessibility} />
      : <input {...attrs as ComponentProps<"input">} {...accessibility} />}
    {error && <p className="field-error" id={id + "-error"}>{error}</p>}
  </div>;
}
