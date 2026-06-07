"use client";

import { useState, useEffect, useRef } from "react";
import { RoleSelector } from "./RoleSelector";

export interface BasicInfoData {
  full_name: string;
  email: string;
  phone: string;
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
}: {
  initial: Partial<BasicInfoData>;
  onValidSubmit: (data: BasicInfoData) => void;
  onChange: (data: BasicInfoData) => void;
  saving: "idle" | "saving" | "saved" | "error";
}) {
  const [data, setData] = useState<BasicInfoData>({
    full_name: initial.full_name ?? "",
    email: initial.email ?? "",
    phone: initial.phone ?? "",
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
  const isFirst = useRef(true);

  // Debounced autosave: emit onChange after the user stops typing
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    const t = setTimeout(() => onChange(data), 600);
    return () => clearTimeout(t);
  }, [data, onChange]);

  function update<K extends keyof BasicInfoData>(key: K, value: BasicInfoData[K]) {
    setData((d) => ({ ...d, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (data.full_name.trim().length < 2) next.full_name = "Your name, please.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
      next.email = "We need a real email so we can write back.";
    if (data.role_interests.length === 0)
      next.role_interests = "Pick at least one role (you can pick up to 3).";
    if (data.role_interests.includes("other") && data.role_other.trim().length === 0)
      next.role_other = "Tell us the role you have in mind.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  return (
    <form
      className="play-stepshell"
      onSubmit={(e) => {
        e.preventDefault();
        if (validate()) onValidSubmit(data);
      }}
    >
      <header className="play-stepshell__header">
        <div className="play-stepshell__meta">
          <span className="play-stepshell__step">
            Step 1 of 6
          </span>
          <SaveIndicator status={saving} />
        </div>
        <h1 className="play-stepshell__title">
          Tell us who you are.
        </h1>
        <p className="play-stepshell__subtitle">
          The basics. Two minutes. Auto-saved as you go.
        </p>
      </header>

      <div className="play-stepshell__body">
        <Field label="Full name" error={errors.full_name} required>
          <input
            type="text"
            value={data.full_name}
            onChange={(e) => update("full_name", e.target.value)}
            autoComplete="name"
            required
            className="play-input"
          />
        </Field>

        <Field label="Email" error={errors.email} required helper="We'll send your application confirmation here.">
          <input
            type="email"
            value={data.email}
            onChange={(e) => update("email", e.target.value)}
            autoComplete="email"
            required
            className="play-input"
          />
        </Field>

        <Field label="Phone" helper="Optional. We only text about scheduling.">
          <input
            type="tel"
            value={data.phone}
            onChange={(e) => update("phone", e.target.value)}
            autoComplete="tel"
            className="play-input"
          />
        </Field>

        <div className="grid md:grid-cols-2 gap-6">
          <Field label="City">
            <input
              type="text"
              value={data.city}
              onChange={(e) => update("city", e.target.value)}
              autoComplete="address-level2"
              placeholder="Leeds, London, Bristol…"
              className="play-input"
            />
          </Field>
          <Field label="University" helper="Or last place you studied. Type the full name.">
            <input
              type="text"
              value={data.university}
              onChange={(e) => update("university", e.target.value)}
              placeholder="University of Leeds"
              list="uni-suggest"
              className="play-input"
            />
            {/* Suggestions are non-binding — free text is the source of truth */}
            <datalist id="uni-suggest">
              <option value="University of Leeds" />
              <option value="Leeds Beckett University" />
              <option value="University of Manchester" />
              <option value="University College London" />
              <option value="Imperial College London" />
              <option value="University of Cambridge" />
              <option value="University of Oxford" />
              <option value="University of Edinburgh" />
              <option value="University of Bristol" />
              <option value="University of Warwick" />
            </datalist>
          </Field>
        </div>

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

        <Field label="Availability" helper="Full-time? Part-time? Hours per week? Start date?">
          <textarea
            value={data.availability}
            onChange={(e) => update("availability", e.target.value)}
            rows={2}
            placeholder="e.g. 15 hrs/week from September, full-time from January"
            className="play-textarea"
          />
        </Field>

        <fieldset className="play-fieldset">
          <legend className="play-fieldset__legend">
            Links · all optional
          </legend>
          <Field label="LinkedIn">
            <input
              type="url"
              value={data.linkedin_url}
              onChange={(e) => update("linkedin_url", e.target.value)}
              placeholder="https://linkedin.com/in/…"
              className="play-input"
            />
          </Field>
          <Field label="Portfolio / personal site">
            <input
              type="url"
              value={data.portfolio_url}
              onChange={(e) => update("portfolio_url", e.target.value)}
              placeholder="https://…"
              className="play-input"
            />
          </Field>
          <div className="grid md:grid-cols-2 gap-6">
            <Field label="GitHub">
              <input
                type="url"
                value={data.github_url}
                onChange={(e) => update("github_url", e.target.value)}
                placeholder="https://github.com/…"
                className="play-input"
              />
            </Field>
            <Field label="X / Twitter">
              <input
                type="url"
                value={data.twitter_url}
                onChange={(e) => update("twitter_url", e.target.value)}
                placeholder="https://x.com/…"
                className="play-input"
              />
            </Field>
          </div>
        </fieldset>
      </div>

      <div className="play-stepshell__nav">
        <p className="play-stepshell__step">
          Step 1 of 6 · Auto-saved
        </p>
        <button type="submit" className="play-stepshell__next">
          Continue →
        </button>
      </div>
    </form>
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
        {required && <span className="play-field__required" aria-hidden="true">*</span>}
      </span>
      {children}
      {helper && !error && (
        <p className="play-field__helper">{helper}</p>
      )}
      {error && (
        <p className="play-field__error" role="alert">
          {error}
        </p>
      )}
    </label>
  );
}

function SaveIndicator({ status }: { status: "idle" | "saving" | "saved" | "error" }) {
  return (
    <span
      className={`play-saveindicator play-saveindicator--${status}`}
      aria-live="polite"
    >
      <span className="play-saveindicator__dot" aria-hidden="true" />
      {status === "idle" && "Ready"}
      {status === "saving" && "Saving…"}
      {status === "saved" && "Saved"}
      {status === "error" && "Save failed"}
    </span>
  );
}
