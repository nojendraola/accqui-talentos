"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  FileUp,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  earliestRentMonth,
  latestPaymentDate,
  latestRentMonth,
  RENT_PAYER_TYPES,
  RENT_RECIPIENT_TYPES,
  validateRentEvidence,
  type RentEvidenceFieldErrors,
} from "@/lib/rewards/rent-evidence-policy";

type Draft = {
  recipientType: string;
  payerType: string;
  tenancyMonth: string;
  paymentDate: string;
  amountPounds: string;
  recipientName: string;
};

type ServerResult = {
  id: string;
  tenancyMonth: string;
  status: "processing" | "verified" | "more_information_required" | "duplicate" | "not_eligible" | "technical_failure";
  pointsAwarded: number;
  pointsState: "pending" | "confirmed" | "none";
  createdAt: string;
  label: string;
  detail: string;
};

type Phase =
  | { kind: "editing" }
  | { kind: "uploading"; progress: number }
  | { kind: "checking" }
  | { kind: "result"; result: ServerResult }
  | { kind: "failed"; message: string; retryable: boolean; signIn?: boolean };

const EMPTY: Draft = { recipientType: "", payerType: "", tenancyMonth: "", paymentDate: "", amountPounds: "", recipientName: "" };

function newKey(): string {
  return crypto.randomUUID();
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  if (!year || !m) return month;
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function RentEvidenceForm() {
  const router = useRouter();
  const formId = useId();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<RentEvidenceFieldErrors>({});
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  // One key per exact payload. A retry of an unchanged submission reuses it so
  // the Rewards API replays the first decision instead of checking (and
  // potentially awarding) twice. Any edit produces a new key.
  const keyRef = useRef<string>("");
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const resultRef = useRef<HTMLHeadingElement | null>(null);
  const [limits] = useState(() => {
    const now = new Date();
    return { minMonth: earliestRentMonth(now), maxMonth: latestRentMonth(now), maxDate: latestPaymentDate(now) };
  });

  const busy = phase.kind === "uploading" || phase.kind === "checking";

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  useEffect(() => () => xhrRef.current?.abort(), []);

  useEffect(() => {
    if (phase.kind === "result" || phase.kind === "failed") resultRef.current?.focus();
  }, [phase.kind]);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    keyRef.current = "";
    setDraft((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
    if (phase.kind === "failed") setPhase({ kind: "editing" });
  }

  function chooseFile(next: File | null) {
    keyRef.current = "";
    setFile(next);
    setErrors((current) => ({ ...current, document: undefined }));
    if (phase.kind === "failed") setPhase({ kind: "editing" });
  }

  function clearFile() {
    chooseFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function send() {
    const checked = validateRentEvidence({ ...draft }, file);
    if (!checked.ok) {
      setErrors(checked.errors);
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    if (!file || busy) return;
    if (!keyRef.current) keyRef.current = newKey();

    const body = new FormData();
    for (const [key, value] of Object.entries(draft)) body.set(key, value.trim());
    body.set("idempotencyKey", keyRef.current);
    body.set("document", file, file.name);

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open("POST", "/api/rewards/rent-evidence");
    xhr.setRequestHeader("x-accqui-rewards", "1");
    xhr.responseType = "json";
    xhr.timeout = 90_000;
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const progress = Math.min(100, Math.round((event.loaded / event.total) * 100));
      setPhase(progress >= 100 ? { kind: "checking" } : { kind: "uploading", progress });
    };
    xhr.upload.onload = () => setPhase({ kind: "checking" });
    xhr.onerror = () => setPhase({ kind: "failed", message: "The connection dropped before we got an answer. Your details are still here—try again and you will not be rewarded twice.", retryable: true });
    xhr.ontimeout = () => setPhase({ kind: "failed", message: "The check is taking longer than expected. Try again—if it already finished, you will see the same result and no duplicate points.", retryable: true });
    xhr.onload = () => {
      const payload = (xhr.response ?? {}) as { ok?: boolean; result?: ServerResult; message?: string; code?: string; fieldErrors?: RentEvidenceFieldErrors };
      if (xhr.status === 200 && payload.ok && payload.result) {
        keyRef.current = "";
        setPhase({ kind: "result", result: payload.result });
        router.refresh();
        return;
      }
      if (payload.fieldErrors) setErrors(payload.fieldErrors);
      // A pause is not a transient failure: offering "Try again" would only repeat the refusal.
      const retryable = payload.code !== "paused" && (xhr.status >= 500 || xhr.status === 429 || xhr.status === 0);
      if (xhr.status === 409) keyRef.current = "";
      setPhase({
        kind: "failed",
        message: payload.message ?? "We could not check this evidence. Try again in a moment.",
        retryable,
        signIn: xhr.status === 401,
      });
    };
    setPhase({ kind: "uploading", progress: 0 });
    xhr.send(body);
  }

  function startAnother(keepDetails: boolean) {
    keyRef.current = "";
    if (!keepDetails) setDraft(EMPTY);
    clearFile();
    setErrors({});
    setPhase({ kind: "editing" });
  }

  if (phase.kind === "result") {
    const { result } = phase;
    const confirmedAward = result.pointsState === "confirmed" && result.pointsAwarded > 0;
    const pendingAward = result.pointsState === "pending" && result.pointsAwarded > 0;
    const needsNewDocument = result.status === "more_information_required" || result.status === "technical_failure";
    const tone = confirmedAward ? "is-success" : pendingAward || result.status === "processing" ? "is-pending" : result.status === "verified" ? "is-neutral" : "is-warning";
    return (
      <section className={`rent-result ${tone}`} aria-live="polite">
        <span className="rent-result__icon">{confirmedAward ? <CheckCircle2 size={26} aria-hidden /> : pendingAward || result.status === "processing" ? <Clock3 size={26} aria-hidden /> : <AlertCircle size={26} aria-hidden />}</span>
        <div>
          <span className="rewards-kicker">{monthLabel(result.tenancyMonth)} · {result.label}</span>
          <h2 ref={resultRef} tabIndex={-1}>{pendingAward ? `${result.pointsAwarded.toLocaleString("en-GB")} points pending` : confirmedAward ? `${result.pointsAwarded.toLocaleString("en-GB")} points confirmed` : result.status === "processing" ? "Your evidence is being checked" : result.label}</h2>
          <p>{result.detail}</p>
          {confirmedAward ? <p className="rent-result__note">These points are confirmed and ready to spend with participating local businesses.</p> : null}
          {result.status === "processing" ? <p className="rent-result__note">You do not need to submit it again. Points are not spendable while checks are in progress; the confirmed result will appear below.</p> : null}
          <div className="rent-result__actions">
            {confirmedAward ? <Link className="rent-button" href="/app/rewards">Use your points <ArrowRight size={16} aria-hidden /></Link> : null}
            {needsNewDocument ? <button type="button" className="rent-button" onClick={() => startAnother(true)}><RotateCcw size={16} aria-hidden /> Try with a clearer document</button> : null}
            <Link className="rent-button rent-button--quiet" href="/app/activity">Points activity</Link>
            <button type="button" className="rent-button rent-button--quiet" onClick={() => startAnother(false)}>Submit another month</button>
          </div>
        </div>
      </section>
    );
  }

  const errorList = Object.entries(errors).filter((entry): entry is [string, string] => Boolean(entry[1]));
  const fieldId = (name: string) => `${formId}-${name}`;
  const described = (name: keyof RentEvidenceFieldErrors) => (errors[name] ? `${fieldId(name)}-error` : undefined);

  return (
    <section className="rewards-rent-upload" aria-labelledby={`${formId}-title`}>
      <div className="rent-upload-intro">
        <span className="rewards-kicker">Free for renters · checked automatically</span>
        <h2 id={`${formId}-title`}>Submit rent evidence</h2>
        <p>Tell us about one month’s rent and add a screenshot, receipt or statement that shows the payment. We check the document automatically, usually in a few moments. You earn 1 point for each whole £1 of eligible verified rent, up to 1,500 points per rent month, with one award per month. Accepted points are available immediately, subject to the funded rewards pool.</p>
        <p>Current automated checks support £200–£5,000 of rent you paid yourself, for this month or the previous month, paid within that same month. Sponsored payments and prepaid periods are not supported yet. Upload evidence of a completed payment, not a payment request.</p>
      </div>

      {errorList.length > 0 ? (
        <div className="rent-error-summary" role="alert" tabIndex={-1} ref={summaryRef}>
          <strong>Check {errorList.length === 1 ? "this detail" : "these details"}</strong>
          <ul>{errorList.map(([name, message]) => <li key={name}><a href={`#${fieldId(name)}`}>{message}</a></li>)}</ul>
        </div>
      ) : null}

      {phase.kind === "failed" ? (
        <div className="rent-notice rent-notice--error" role="alert">
          <h3 ref={resultRef} tabIndex={-1}>We couldn’t finish the check</h3>
          <p>{phase.message}</p>
          <div className="rent-result__actions">
            {phase.signIn ? <Link className="rent-button" href="/auth/signin?reauth=1&next=/app/rent">Sign in again</Link> : null}
            {phase.retryable ? <button type="button" className="rent-button" onClick={send}><RotateCcw size={16} aria-hidden /> Try again</button> : null}
          </div>
        </div>
      ) : null}

      <form
        className="rent-evidence-form"
        noValidate
        aria-busy={busy}
        onSubmit={(event) => { event.preventDefault(); send(); }}
      >
        <fieldset className="rent-choice" disabled={busy} aria-describedby={described("recipientType")}>
          <legend>Who received the rent?</legend>
          <div className="rent-choice__grid" id={fieldId("recipientType")}>
            {RENT_RECIPIENT_TYPES.map(([value, label]) => (
              <label key={value} className={draft.recipientType === value ? "is-selected" : undefined}>
                <input type="radio" name="recipientType" value={value} checked={draft.recipientType === value} onChange={() => update("recipientType", value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {errors.recipientType ? <p className="rent-field-error" id={`${fieldId("recipientType")}-error`}>{errors.recipientType}</p> : null}
        </fieldset>

        <fieldset className="rent-choice" disabled={busy} aria-describedby={described("payerType")}>
          <legend>Who made the payment?</legend>
          <div className="rent-choice__grid" id={fieldId("payerType")}>
            {RENT_PAYER_TYPES.filter(([value]) => value === "self").map(([value, label]) => (
              <label key={value} className={draft.payerType === value ? "is-selected" : undefined}>
                <input type="radio" name="payerType" value={value} checked={draft.payerType === value} onChange={() => update("payerType", value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {errors.payerType ? <p className="rent-field-error" id={`${fieldId("payerType")}-error`}>{errors.payerType}</p> : null}
        </fieldset>

        <fieldset className="rent-details" disabled={busy}>
          <legend>Payment details</legend>
          <label htmlFor={fieldId("tenancyMonth")}>Rent month
            <input id={fieldId("tenancyMonth")} name="tenancyMonth" type="month" min={limits.minMonth} max={limits.maxMonth} value={draft.tenancyMonth} onChange={(e) => update("tenancyMonth", e.target.value)} aria-invalid={Boolean(errors.tenancyMonth)} aria-describedby={described("tenancyMonth")} required />
            {errors.tenancyMonth ? <span className="rent-field-error" id={`${fieldId("tenancyMonth")}-error`}>{errors.tenancyMonth}</span> : null}
          </label>
          <label htmlFor={fieldId("paymentDate")}>Payment date
            <input id={fieldId("paymentDate")} name="paymentDate" type="date" max={limits.maxDate} value={draft.paymentDate} onChange={(e) => update("paymentDate", e.target.value)} aria-invalid={Boolean(errors.paymentDate)} aria-describedby={described("paymentDate")} required />
            {errors.paymentDate ? <span className="rent-field-error" id={`${fieldId("paymentDate")}-error`}>{errors.paymentDate}</span> : null}
          </label>
          <label htmlFor={fieldId("amountPounds")}>Amount paid
            <span className="rent-money"><span aria-hidden>£</span><input id={fieldId("amountPounds")} name="amountPounds" inputMode="decimal" autoComplete="off" placeholder="725.00" value={draft.amountPounds} onChange={(e) => update("amountPounds", e.target.value.replace(/[£,\s]/g, ""))} aria-invalid={Boolean(errors.amountPounds)} aria-describedby={described("amountPounds")} required /></span>
            {errors.amountPounds ? <span className="rent-field-error" id={`${fieldId("amountPounds")}-error`}>{errors.amountPounds}</span> : null}
          </label>
          <label htmlFor={fieldId("recipientName")}>Recipient name
            <input id={fieldId("recipientName")} name="recipientName" autoComplete="off" maxLength={160} placeholder="As shown on the payment" value={draft.recipientName} onChange={(e) => update("recipientName", e.target.value)} aria-invalid={Boolean(errors.recipientName)} aria-describedby={described("recipientName")} required />
            {errors.recipientName ? <span className="rent-field-error" id={`${fieldId("recipientName")}-error`}>{errors.recipientName}</span> : null}
          </label>
        </fieldset>

        <div className={errors.document ? "rent-file has-error" : "rent-file"}>
          <label htmlFor={fieldId("document")}>
            <FileUp size={22} aria-hidden />
            <span><strong>{file ? "Change document" : "Add your evidence"}</strong><small>Screenshot, photo or PDF showing the amount, date and who was paid. JPG, PNG or PDF, up to 8 MB.</small></span>
          </label>
          <input ref={fileInputRef} id={fieldId("document")} name="document" type="file" accept="image/jpeg,image/png,application/pdf" disabled={busy} onChange={(e) => chooseFile(e.target.files?.[0] ?? null)} aria-invalid={Boolean(errors.document)} aria-describedby={described("document")} />
          {file ? <div className="rent-file__chosen"><span>{file.name}</span><small>{formatSize(file.size)}</small><button type="button" onClick={clearFile} disabled={busy} aria-label={`Remove ${file.name}`}><X size={16} aria-hidden /></button></div> : null}
          {errors.document ? <p className="rent-field-error" id={`${fieldId("document")}-error`}>{errors.document}</p> : null}
        </div>

        {busy ? (
          <div className="rent-progress" role="status" aria-live="polite">
            <LoaderCircle className="rewards-check-in__spinner" size={18} aria-hidden />
            <div>
              <strong>{phase.kind === "uploading" ? `Uploading securely… ${phase.progress}%` : "Checking your document…"}</strong>
              <span>{phase.kind === "uploading" ? "Keep this page open." : "We’re reading the amount, date and recipient. This usually takes a few moments."}</span>
              <progress max={100} value={phase.kind === "uploading" ? phase.progress : undefined} aria-label="Submission progress" />
            </div>
          </div>
        ) : null}

        <button type="submit" disabled={busy}>{busy ? "Checking…" : "Submit rent evidence"}</button>
      </form>

      <div className="rent-privacy">
        <ShieldCheck size={18} aria-hidden />
        <p>Your document is stored privately and used only to run eligibility checks and prevent misuse. Businesses never see it, and it is never shared publicly. Hide unrelated transactions and unnecessary sensitive information, leaving the rent amount, date and recipient legible. Read how <Link href="/legal/privacy#checks">automatic checks and your data</Link> work before uploading. Once the automatic checks accept your evidence, the confirmed points are ready to spend immediately. Earlier pending awards remain unavailable until they are settled. Contact <a href="mailto:support@accqui.com">support</a> to question a result.</p>
      </div>
    </section>
  );
}
