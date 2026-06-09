// /admin/email-templates — admin/super-admin can see every transactional email
// Accqui sends, with rendered previews using sample variables. Click into any
// template for the full HTML preview + plain-text version + variable docs.
//
// Auth: admin/super_admin only (handled by admin/layout.tsx redirect).
//
// Editing: not yet — templates live in src/lib/email/templates.ts.
// DB-backed override layer is a planned follow-up.

import type { Metadata } from "next";
import Link from "next/link";
import {
  EMAIL_TEMPLATES,
  type EmailTemplate,
  buildSampleVars,
} from "@/lib/email/templates";

export const metadata: Metadata = {
  title: "Email templates",
  robots: { index: false, follow: false },
};

export default async function EmailTemplatesIndex() {
  const templates = Object.values(EMAIL_TEMPLATES);
  return (
    <div style={{ padding: "32px 0", maxWidth: 960 }}>
      <header style={{ marginBottom: 24 }}>
        <h1
          style={{
            margin: 0,
            fontSize: 28,
            fontWeight: 800,
            letterSpacing: "-0.02em",
          }}
        >
          Email templates
        </h1>
        <p
          style={{
            margin: "8px 0 0",
            color: "var(--brand-gray-admin)",
            fontSize: 15,
          }}
        >
          Every email Accqui sends. Click any template for the full preview.
          Customisation (editing) is rolling out next — for now, contact
          engineering to change copy.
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
          borderRadius: 16,
          fontSize: 13,
          color: "var(--brand-gray-admin)",
          lineHeight: 1.6,
        }}
      >
        <strong style={{ color: "var(--brand-ink-admin)" }}>
          What you&apos;re seeing:
        </strong>{" "}
        Each template is the actual code that ships in production. The
        preview uses the &quot;sample&quot; variable values declared on each
        template — real sends substitute the live values (the applicant&apos;s
        name, the booking URL, etc.). All sends go through Resend on the
        verified mail.accqui.com domain.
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
        borderRadius: 16,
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
        View preview →
      </div>
    </Link>
  );
}
