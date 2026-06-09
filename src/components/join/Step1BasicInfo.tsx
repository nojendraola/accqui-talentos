"use client";

import { useState, useEffect, useRef, useTransition } from "react";
import { RoleSelector } from "./RoleSelector";
import { normalizeUrl, type Platform } from "@/lib/url-normalize";
import type { OtpResult } from "@/app/join/apply/otp-actions";
import {
  COUNTRIES,
  UK_CITIES,
  INDIAN_STATES,
  INDIAN_CITIES_BY_STATE,
} from "@/lib/locations";

export interface BasicInfoData {
  full_name: string;
  email: string;
  phone: string;
  /** Selected country (always required). */
  country: string;
  /** Selected state — only used when country is India. */
  state: string;
  city: string;
  university: string;
  role_interests: string[];
  role_other: string;
  linkedin_url: string;
  portfolio_url: string;
  github_url: string;
  twitter_url: string;
  availability: string;
}

export function Step1BasicInfo({
  initial,
  onValidSubmit,
  onChange,
  saving,
  emailVerified,
  onRequestOtp,
  onVerifyOtp,
  onVerifiedChange,
}: {
  initial: Partial<BasicInfoData>;
  onValidSubmit: (data: BasicInfoData) => void;
  onChange: (data: BasicInfoData) => void;
  saving: "idle" | "saving" | "saved" | "error";
  /** True if the current `data.email` has been verified via OTP. */
  emailVerified: boolean;
  /** Mint + send a code to the email. */
  onRequestOtp: (email: string) => Promise<OtpResult>;
  /** Verify a code against the email. */
  onVerifyOtp: (email: string, code: string) => Promise<OtpResult>;
  /** Bubble up verification state changes (e.g. on email edit, set false). */
  onVerifiedChange: (verified: boolean) => void;
}) {
  const [data, setData] = useState<BasicInfoData>({
    full_name: initial.full_name ?? "",
    email: initial.email ?? "",
    phone: initial.phone ?? "",
    country: initial.country ?? "",
    state: initial.state ?? "",
    city: initial.city ?? "",
    university: initial.university ?? "",
    role_interests: initial.role_interests ?? [],
    role_other: initial.role_other ?? "",
    linkedin_url: initial.linkedin_url ?? "",
    portfolio_url: initial.portfolio_url ?? "",
    github_url: initial.github_url ?? "",
    twitter_url: initial.twitter_url ?? "",
    availability: initial.availability ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [urlOk, setUrlOk] = useState<Record<string, boolean>>({});
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const isFirst = useRef(true);
  const firstInputRef = useRef<HTMLInputElement>(null);

  // ─── OTP state ─────────────────────────────────────────────────────────
  // Lives entirely inside Step 1; parent owns the final emailVerified
  // boolean. Tracks: has a code been sent yet (showing the code input
  // panel), the user's in-progress code entry, any error from the last
  // verify, busy state for both actions, and the resend cooldown.
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpStatus, setOtpStatus] = useState<"idle" | "sending" | "verifying">("idle");
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);
  const [now, setNow] = useState<number>(() => Date.now());
  const [, startTransition] = useTransition();

  // Tick the cooldown counter every second while it's active.
  useEffect(() => {
    if (cooldownUntil === 0 || cooldownUntil <= Date.now()) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  const cooldownSecondsLeft = Math.max(
    0,
    Math.ceil((cooldownUntil - now) / 1000),
  );
  const canSendOtp =
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email) &&
    otpStatus === "idle" &&
    cooldownSecondsLeft === 0 &&
    !emailVerified;

  // Debounced autosave: emit onChange after the user stops typing.
  // We DON'T gate on emailVerified here — partial drafts of name/role/etc
  // are still useful to save even before verification (the server-side
  // saveDraft handles "no row yet, do nothing" gracefully when email is
  // unverified; ApplicationWizard's saveStep1 also short-circuits when
  // email/full_name is empty).
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    const t = setTimeout(() => onChange(data), 600);
    return () => clearTimeout(t);
  }, [data, onChange]);

  // Autofocus the first field on mount
  useEffect(() => {
    firstInputRef.current?.focus();
  }, []);

  function update<K extends keyof BasicInfoData>(key: K, value: BasicInfoData[K]) {
    setData((d) => ({ ...d, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
    // Editing the email invalidates any prior OTP verification — they
    // must verify the new address before they can continue.
    if (key === "email") {
      if (emailVerified) onVerifiedChange(false);
      setOtpSent(false);
      setOtpCode("");
      setOtpError("");
    }
  }

  function handleSendOtp() {
    if (!canSendOtp) return;
    setOtpStatus("sending");
    setOtpError("");
    startTransition(async () => {
      const r = await onRequestOtp(data.email.trim().toLowerCase());
      setOtpStatus("idle");
      if (!r.ok) {
        setOtpError(r.message);
        return;
      }
      setOtpSent(true);
      // 60 second cooldown before they can re-send.
      setCooldownUntil(Date.now() + 60_000);
      setNow(Date.now());
    });
  }

  function handleVerifyOtp() {
    if (otpStatus !== "idle" || !/^\d{6}$/.test(otpCode)) return;
    setOtpStatus("verifying");
    setOtpError("");
    startTransition(async () => {
      const r = await onVerifyOtp(data.email.trim().toLowerCase(), otpCode);
      setOtpStatus("idle");
      if (r.verified) {
        onVerifiedChange(true);
        setOtpSent(false);
        setOtpCode("");
      } else {
        setOtpError(r.message);
      }
    });
  }

  function handleUrlBlur(key: keyof BasicInfoData, platform: Platform) {
    const raw = data[key] as string;
    if (!raw.trim()) return;
    const result = normalizeUrl(raw, platform);
    if (result.error) {
      setErrors((e) => ({ ...e, [key]: result.error! }));
      setUrlOk((u) => ({ ...u, [key]: false }));
    } else if (result.url) {
      // Auto-fix the field value and show success tick
      setData((d) => ({ ...d, [key]: result.url! }));
      setErrors((e) => ({ ...e, [key]: "" }));
      setUrlOk((u) => ({ ...u, [key]: true }));
    }
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (data.full_name.trim().length < 2) next.full_name = "Your name, please.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
      next.email = "We need a real email so we can write back.";
    else if (!emailVerified)
      next.email = "Please verify your email — we sent a 6-digit code.";
    if (data.role_interests.length === 0)
      next.role_interests = "Pick at least one role (you can pick up to 3).";
    if (data.role_interests.includes("other") && data.role_other.trim().length === 0)
      next.role_other = "Tell us the role you have in mind.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (validate()) {
      setSubmitting(true);
      onValidSubmit(data);
    }
  }

  return (
    <form className="play-stepshell" onSubmit={handleSubmit}>
      <header className="play-stepshell__header">
        <div className="play-stepshell__meta">
          <span className="play-stepshell__step">STEP 1 OF 6</span>
          <SaveIndicator status={saving} />
        </div>
        <h1 className="play-stepshell__title">Tell us who you are.</h1>
        <p className="play-stepshell__subtitle">
          The basics. Two minutes. Auto-saved as you go.
        </p>
      </header>

      <div className="play-stepshell__body play-stepshell__body--spacious">

        {/* ── Required group ── */}
        <Field label="Full name" error={errors.full_name} required>
          <input
            ref={firstInputRef}
            type="text"
            value={data.full_name}
            onChange={(e) => update("full_name", e.target.value)}
            autoComplete="name"
            required
            aria-invalid={errors.full_name ? true : undefined}
            className="play-input"
          />
        </Field>

        <Field
          label="Email"
          error={errors.email}
          helper={
            emailVerified
              ? "Verified — you're good to continue."
              : "We'll email you a 6-digit code to verify this address."
          }
          required
        >
          <div className="play-otp-wrap">
            <input
              type="email"
              value={data.email}
              onChange={(e) => update("email", e.target.value)}
              autoComplete="email"
              required
              readOnly={emailVerified}
              aria-invalid={errors.email ? true : undefined}
              className={`play-input${emailVerified ? " play-input--verified" : ""}`}
            />
            {emailVerified ? (
              <span className="play-otp-badge" aria-label="Email verified">
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M3.5 8.5l3 3 6-7"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </svg>
                Verified
              </span>
            ) : (
              <button
                type="button"
                onClick={handleSendOtp}
                disabled={!canSendOtp}
                className="play-otp-cta"
              >
                {otpStatus === "sending"
                  ? "Sending…"
                  : cooldownSecondsLeft > 0
                    ? `Wait ${cooldownSecondsLeft}s`
                    : otpSent
                      ? "Resend code"
                      : "Send code"}
              </button>
            )}
          </div>

          {/* OTP code-entry panel — shown after a successful send and while
              the email isn't verified yet. */}
          {otpSent && !emailVerified && (
            <div className="play-otp-panel" role="group" aria-label="Verify email">
              <label htmlFor="otp-code" className="play-otp-panel__label">
                Enter the 6-digit code we sent to{" "}
                <strong>{data.email}</strong>
              </label>
              <div className="play-otp-panel__row">
                <input
                  id="otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) =>
                    setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="••••••"
                  className="play-input play-otp-input"
                  autoFocus
                  aria-invalid={otpError ? true : undefined}
                />
                <button
                  type="button"
                  onClick={handleVerifyOtp}
                  disabled={otpCode.length !== 6 || otpStatus !== "idle"}
                  className="play-otp-verify"
                >
                  {otpStatus === "verifying" ? "Verifying…" : "Verify"}
                </button>
              </div>
              {otpError && (
                <p className="play-field__error" role="alert">
                  {otpError}
                </p>
              )}
              <div className="play-otp-panel__hint">
                {cooldownSecondsLeft > 0 ? (
                  <span>Resend in {cooldownSecondsLeft}s</span>
                ) : (
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={!canSendOtp}
                    className="play-otp-resend"
                  >
                    Resend the code
                  </button>
                )}
                <span aria-hidden="true"> · </span>
                <span>Code expires in 10 minutes.</span>
              </div>
            </div>
          )}
        </Field>

        <Field label="What role(s) interest you?" error={errors.role_interests} required>
          <RoleSelector
            value={data.role_interests}
            onChange={(next) => update("role_interests", next)}
            otherValue={data.role_other}
            onOtherChange={(next) => update("role_other", next)}
          />
          {errors.role_other && (
            <p className="play-field__error" role="alert">
              {errors.role_other}
            </p>
          )}
        </Field>

        {/* ── Progressive disclosure: optional fields ── */}
        <div className="play-disclosure">
          <button
            type="button"
            className="play-disclosure__toggle"
            aria-expanded={optionalOpen}
            onClick={() => setOptionalOpen((v) => !v)}
          >
            <span className="play-disclosure__icon" aria-hidden="true">
              {optionalOpen ? "−" : "+"}
            </span>
            <span>Add more about you</span>
            {!optionalOpen && (
              <span className="play-disclosure__hint">
                phone, city, university, links, availability
              </span>
            )}
          </button>

          {optionalOpen && (
            <div className="play-disclosure__body">

              <Field label="Availability" helper="Full-time, part-time, hours per week, start date — whatever fits.">
                <textarea
                  value={data.availability}
                  onChange={(e) => update("availability", e.target.value)}
                  rows={2}
                  placeholder="e.g. 15 hrs/week from September, full-time from January"
                  className="play-textarea"
                />
              </Field>

              <Field label="Phone" helper="Optional — we only ever text about scheduling.">
                <input
                  type="tel"
                  value={data.phone}
                  onChange={(e) => update("phone", e.target.value)}
                  autoComplete="tel"
                  className="play-input"
                />
              </Field>

              {/* ── Location: country → (state if India) → city ── */}
              <Field label="Country" helper="Where you're based right now.">
                <select
                  value={data.country}
                  onChange={(e) => {
                    update("country", e.target.value);
                    // Changing country clears state + city — they're
                    // country-specific. User can re-fill them.
                    update("state", "");
                    update("city", "");
                  }}
                  autoComplete="country-name"
                  className="play-input"
                >
                  <option value="">Select a country…</option>
                  {COUNTRIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>

              {/* State — only when country = India. */}
              {data.country === "India" && (
                <Field label="State / Union territory">
                  <select
                    value={data.state}
                    onChange={(e) => {
                      update("state", e.target.value);
                      // Changing state clears city.
                      update("city", "");
                    }}
                    className="play-input"
                  >
                    <option value="">Select a state…</option>
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </Field>
              )}

              <div className="grid md:grid-cols-2 gap-6">
                <Field
                  label="City"
                  helper={
                    data.country === "United Kingdom"
                      ? "Pick from the list or type any UK city."
                      : data.country === "India" && data.state
                        ? "Pick a city in your state, or type any."
                        : data.country === "India"
                          ? "Select a state above first, then pick a city."
                          : "Free type — any city in the world."
                  }
                >
                  <input
                    type="text"
                    value={data.city}
                    onChange={(e) => update("city", e.target.value)}
                    autoComplete="address-level2"
                    list={
                      data.country === "United Kingdom"
                        ? "city-suggest-uk"
                        : data.country === "India" && data.state
                          ? "city-suggest-in"
                          : undefined
                    }
                    placeholder={
                      data.country === "United Kingdom"
                        ? "Leeds, London, Manchester…"
                        : data.country === "India" && data.state
                          ? "Mumbai, Bengaluru, Lucknow…"
                          : "Your city"
                    }
                    className="play-input"
                  />
                  {data.country === "United Kingdom" && (
                    <datalist id="city-suggest-uk">
                      {UK_CITIES.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  )}
                  {data.country === "India" && data.state && (
                    <datalist id="city-suggest-in">
                      {(INDIAN_CITIES_BY_STATE[data.state] ?? []).map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  )}
                </Field>
                <Field label="University" helper="Or the last place you studied. Type any name.">
                  <input
                    type="text"
                    value={data.university}
                    onChange={(e) => update("university", e.target.value)}
                    placeholder="e.g. University of Leeds, IIT Bombay, NYU…"
                    className="play-input"
                  />
                </Field>
              </div>

              <fieldset className="play-fieldset">
                <legend className="play-fieldset__legend">Links · all optional</legend>

                <UrlField
                  label="LinkedIn"
                  value={data.linkedin_url}
                  onChange={(v) => update("linkedin_url", v)}
                  onBlur={() => handleUrlBlur("linkedin_url", "linkedin")}
                  error={errors.linkedin_url}
                  ok={urlOk.linkedin_url}
                  placeholder="linkedin.com/in/you  or  @yourhandle"
                />

                <UrlField
                  label="Portfolio / personal site"
                  value={data.portfolio_url}
                  onChange={(v) => update("portfolio_url", v)}
                  onBlur={() => handleUrlBlur("portfolio_url", "portfolio")}
                  error={errors.portfolio_url}
                  ok={urlOk.portfolio_url}
                  placeholder="yoursite.com"
                />

                <div className="grid md:grid-cols-2 gap-6">
                  <UrlField
                    label="GitHub"
                    value={data.github_url}
                    onChange={(v) => update("github_url", v)}
                    onBlur={() => handleUrlBlur("github_url", "github")}
                    error={errors.github_url}
                    ok={urlOk.github_url}
                    placeholder="github.com/you  or  @yourhandle"
                  />
                  <UrlField
                    label="X / Twitter"
                    value={data.twitter_url}
                    onChange={(v) => update("twitter_url", v)}
                    onBlur={() => handleUrlBlur("twitter_url", "x")}
                    error={errors.twitter_url}
                    ok={urlOk.twitter_url}
                    placeholder="x.com/you  or  @yourhandle"
                  />
                </div>
              </fieldset>
            </div>
          )}
        </div>
      </div>

      <div className="play-stepshell__nav">
        <p className="play-stepshell__step">STEP 1 OF 6 · AUTO-SAVED</p>
        <button
          type="submit"
          className={`play-stepshell__next${submitting ? " play-stepshell__next--loading" : ""}`}
          disabled={submitting || !emailVerified}
          title={!emailVerified ? "Verify your email to continue" : undefined}
        >
          {submitting ? (
            "Saving…"
          ) : !emailVerified ? (
            "Verify email to continue"
          ) : (
            <>
              Continue
              <span className="play-btn__arrow" aria-hidden="true">
                →
              </span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function UrlField({
  label,
  value,
  onChange,
  onBlur,
  error,
  ok,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  error?: string;
  ok?: boolean;
  placeholder?: string;
}) {
  return (
    <Field label={label} error={error}>
      <div className="play-url-wrap">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          className={`play-input${error ? " play-input--error" : ""}`}
        />
        {ok && !error && (
          <span className="play-url-ok" aria-label="Link looks good">✓</span>
        )}
      </div>
    </Field>
  );
}

function Field({
  label,
  helper,
  error,
  required,
  children,
}: {
  label: string;
  helper?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="play-field">
      <span className="play-field__label">
        {label}
        {required && (
          <span className="play-field__required" aria-hidden="true">
            *
          </span>
        )}
      </span>
      {children}
      {helper && !error && <p className="play-field__helper">{helper}</p>}
      {error && (
        <p className="play-field__error" role="alert">
          {error}
        </p>
      )}
    </label>
  );
}

function SaveIndicator({
  status,
}: {
  status: "idle" | "saving" | "saved" | "error";
}) {
  return (
    <span
      className={`play-saveindicator play-saveindicator--${status}`}
      aria-live="polite"
    >
      <span className="play-saveindicator__dot" aria-hidden="true" />
      {status === "idle" && "READY"}
      {status === "saving" && "SAVING…"}
      {status === "saved" && "SAVED"}
      {status === "error" && "SAVE FAILED"}
    </span>
  );
}
