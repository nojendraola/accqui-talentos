// /admin/email-templates — admin/super-admin can see every transactional email
// Accqui sends, with rendered previews using sample variables. Click into any
// template for the full HTML preview + plain-text version + variable docs,
// plus the editor: override subject/body, pause sends, send a test.
//
// Auth: admin/super_admin only (handled by admin/layout.tsx redirect).
//
// Code defaults live in src/lib/email/templates.ts; admin edits are stored as
// DB-backed overrides (see src/lib/email/template-loader.ts).

import type { Metadata } from "next";
import Link from "next/link";
import {
  EMAIL_TEMPLATES,
  type EmailTemplate,
  buildSampleVars,
} from "@/lib/email/templates";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Email templates",
  robots: { index: false, follow: false },
};

export default async function EmailTemplatesIndex() {
  const templates = Object.values(EMAIL_TEMPLATES).filter(template => template.key !== "events-tickets");
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Email templates
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Every email Accqui sends. Click any template to preview, edit, pause
          sends, or send a test.
        </p>
      </header>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr",
          gap: 14,
        }}
      >
        {templates.map((t) => (
          <TemplateRow key={t.key} template={t} />
        ))}
      </div>

      <div
        style={{
          marginTop: 32,
          padding: "20px 24px",
          background: "rgba(12, 35, 72, 0.06)",
          borderRadius: "var(--radius-card)",
          fontSize: 13,
          color: "var(--brand-gray-admin)",
          lineHeight: 1.6,
        }}
      >
        <strong style={{ color: "var(--brand-ink-admin)" }}>
          What you&apos;re seeing:
        </strong>{" "}
        Each preview renders the template with the &quot;sample&quot; variable
        values declared on it. Real sends substitute the live values (the
        applicant&apos;s name, the booking URL, etc.). Click into any template
        to edit the subject or body, pause sends, or send yourself a test.
        All sends go through Resend on the verified mail.accqui.com domain.
      </div>
    </div>
  );
}

function TemplateRow({ template }: { template: EmailTemplate }) {
  const sampleVars = buildSampleVars(template);
  const rendered = template.render(sampleVars);
  return (
    <Link
      href={`/admin/email-templates/${template.key}`}
      style={{
        display: "block",
        padding: 22,
        background: "white",
        borderRadius: "var(--radius-card)",
        border: "1px solid var(--border)",
        textDecoration: "none",
        color: "inherit",
        transition: "border-color 0.15s, transform 0.15s",
      }}
      className="play-card"
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: 18,
            fontWeight: 700,
            letterSpacing: "-0.01em",
            color: "var(--brand-ink-admin)",
          }}
        >
          {template.name}
        </h2>
        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            padding: "3px 8px",
            borderRadius: 999,
            background:
              template.criticality === "critical"
                ? "#fee"
                : "rgba(12,35,72,0.08)",
            color:
              template.criticality === "critical"
                ? "#b00020"
                : "var(--brand-gray-admin)",
          }}
        >
          {template.criticality}
        </span>
      </div>
      <p
        style={{
          margin: 0,
          fontSize: 14,
          color: "var(--brand-gray-admin)",
          lineHeight: 1.55,
        }}
      >
        {template.description}
      </p>

      <dl
        style={{
          display: "grid",
          gridTemplateColumns: "auto 1fr",
          gap: "6px 16px",
          marginTop: 14,
          fontSize: 13,
        }}
      >
        <dt
          style={{
            color: "var(--brand-gray-admin)",
            fontWeight: 600,
          }}
        >
          When
        </dt>
        <dd
          style={{
            margin: 0,
            color: "var(--brand-ink-admin)",
          }}
        >
          {template.when}
        </dd>
        <dt
          style={{
            color: "var(--brand-gray-admin)",
            fontWeight: 600,
          }}
        >
          Subject
        </dt>
        <dd
          style={{
            margin: 0,
            color: "var(--brand-ink-admin)",
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 13,
          }}
        >
          {rendered.subject}
        </dd>
        <dt
          style={{
            color: "var(--brand-gray-admin)",
            fontWeight: 600,
          }}
        >
          Variables
        </dt>
        <dd
          style={{
            margin: 0,
            color: "var(--brand-ink-admin)",
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 13,
          }}
        >
          {template.variables.length === 0
            ? "(none)"
            : template.variables.map((v) => v.name).join(", ")}
        </dd>
      </dl>

      <div
        style={{
          marginTop: 12,
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: "0.12em",
          textTransform: "uppercase",
          color: "var(--brand-gold)",
        }}
      >
        Preview &amp; edit →
      </div>
    </Link>
  );
}
