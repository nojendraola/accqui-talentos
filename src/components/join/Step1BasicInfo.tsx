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
      className="max-w-3xl mx-auto px-6 py-12 md:py-20 space-y-12"
      onSubmit={(e) => {
        e.preventDefault();
        if (validate()) onValidSubmit(data);
      }}
    >
      <header>
        <div className="flex items-center gap-3 mb-4">
          <span className="text-xs font-bold uppercase tracking-[0.22em]" style={{ color: "var(--brand-rust)" }}>
            Step 1 of 6
          </span>
          <SaveIndicator status={saving} />
        </div>
        <h1
          className="text-5xl md:text-6xl leading-[0.95] tracking-tight mb-3"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          Tell us who you are.
        </h1>
        <p className="text-lg" style={{ color: "var(--brand-gray)" }}>
          The basics. Two minutes. Auto-saved as you go.
        </p>
      </header>

      <Field label="Full name" error={errors.full_name} required>
        <input
          type="text"
          value={data.full_name}
          onChange={(e) => update("full_name", e.target.value)}
          autoComplete="name"
          required
          className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
        />
      </Field>

      <Field label="Email" error={errors.email} required helper="We'll send your application confirmation here.">
        <input
          type="email"
          value={data.email}
          onChange={(e) => update("email", e.target.value)}
          autoComplete="email"
          required
          className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
        />
      </Field>

      <Field label="Phone" helper="Optional. We only text about scheduling.">
        <input
          type="tel"
          value={data.phone}
          onChange={(e) => update("phone", e.target.value)}
          autoComplete="tel"
          className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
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
            className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
          />
        </Field>
        <Field label="University" helper="Or last place you studied. Type the full name.">
          <input
            type="text"
            value={data.university}
            onChange={(e) => update("university", e.target.value)}
            placeholder="University of Leeds"
            list="uni-suggest"
            className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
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
          <p className="mt-2 text-sm" style={{ color: "var(--brand-rust)" }}>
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
          className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)] resize-none"
        />
      </Field>

      <fieldset className="border-t border-[var(--brand-ink)]/20 pt-8 space-y-6">
        <legend className="text-xs font-bold uppercase tracking-[0.22em] mb-4" style={{ color: "var(--brand-rust)" }}>
          Links · all optional
        </legend>
        <Field label="LinkedIn">
          <input
            type="url"
            value={data.linkedin_url}
            onChange={(e) => update("linkedin_url", e.target.value)}
            placeholder="https://linkedin.com/in/…"
            className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
          />
        </Field>
        <Field label="Portfolio / personal site">
          <input
            type="url"
            value={data.portfolio_url}
            onChange={(e) => update("portfolio_url", e.target.value)}
            placeholder="https://…"
            className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
          />
        </Field>
        <div className="grid md:grid-cols-2 gap-6">
          <Field label="GitHub">
            <input
              type="url"
              value={data.github_url}
              onChange={(e) => update("github_url", e.target.value)}
              placeholder="https://github.com/…"
              className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
            />
          </Field>
          <Field label="X / Twitter">
            <input
              type="url"
              value={data.twitter_url}
              onChange={(e) => update("twitter_url", e.target.value)}
              placeholder="https://x.com/…"
              className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
            />
          </Field>
        </div>
      </fieldset>

      <div className="flex items-center justify-between border-t-[3px] border-[var(--brand-ink)] pt-8">
        <p className="text-xs font-bold uppercase tracking-[0.16em]" style={{ color: "var(--brand-gray)" }}>
          Step 1 of 6 · Auto-saved
        </p>
        <button
          type="submit"
          className="px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] bg-[var(--brand-ink)] text-[var(--brand-cream)] hover:bg-[var(--brand-rust)] transition-colors"
        >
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
    <label className="block">
      <span className="block text-xs font-bold uppercase tracking-[0.16em] mb-2" style={{ color: "var(--brand-ink)" }}>
        {label}
        {required && <span className="ml-1" style={{ color: "var(--brand-rust)" }}>*</span>}
      </span>
      {children}
      {helper && !error && (
        <p className="mt-2 text-sm" style={{ color: "var(--brand-gray)" }}>
          {helper}
        </p>
      )}
      {error && (
        <p className="mt-2 text-sm font-medium" style={{ color: "var(--brand-rust)" }}>
          {error}
        </p>
      )}
    </label>
  );
}

function SaveIndicator({ status }: { status: "idle" | "saving" | "saved" | "error" }) {
  const map = {
    idle: { dot: "var(--brand-gray)", text: "Ready" },
    saving: { dot: "var(--brand-ochre)", text: "Saving…" },
    saved: { dot: "#2D7A3D", text: "Saved" },
    error: { dot: "var(--brand-rust)", text: "Save failed" },
  } as const;
  const s = map[status];
  return (
    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em]" style={{ color: s.dot }}>
      <span className="w-2 h-2 rounded-full" style={{ background: s.dot }} />
      {s.text}
    </span>
  );
}
