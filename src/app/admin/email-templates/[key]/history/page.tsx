// /admin/email-templates/[key]/history — show every audit_logs entry for
// this template. Tells admins who changed what (save / reset / disable /
// enable / test-send), when, and (for save/reset) what changed.
//
// Read-only — actual changes happen on the parent /admin/email-templates/[key]
// page. This is the "what happened to this template" historian.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  EMAIL_TEMPLATES,
  type EmailTemplateKey,
  getTemplate,
} from "@/lib/email/templates";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ReadUnavailable } from "@/components/admin/ReadUnavailable";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Template change history",
  robots: { index: false, follow: false },
};

const VALID_KEYS: EmailTemplateKey[] = Object.keys(
  EMAIL_TEMPLATES,
) as EmailTemplateKey[];

// Tunable cap — the audit_logs table grows forever; we don't need to render
// 10k rows. The 200 most recent are plenty for typical ops review.
const HISTORY_LIMIT = 200;

type AuditRow = {
  id: string;
  action: string;
  created_at: string;
  actor_email: string | null;
  actor_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  context: Record<string, unknown> | null;
};

export default async function TemplateHistoryPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;
  if (key === "events-tickets" || !VALID_KEYS.includes(key as EmailTemplateKey)) {
    notFound();
  }
  const typedKey = key as EmailTemplateKey;
  const template = getTemplate(typedKey);

  await requireAdmin();

  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("audit_logs")
    .select("id, action, created_at, actor_email, actor_id, before, after, context")
    .eq("entity_type", "email_template_override")
    .eq("entity_id", typedKey)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);

  if (error) {
    console.error("[history] read failed:", error.message);
  }

  const rows: AuditRow[] = (data ?? []) as AuditRow[];

  return (
    <div style={{ padding: "32px 0", maxWidth: 1080 }}>
      <Link
        href={`/admin/email-templates/${typedKey}`}
        style={{
          fontSize: 13,
          color: "var(--brand-gold)",
          textDecoration: "none",
          fontWeight: 700,
        }}
      >
        ← Back to {template.name}
      </Link>

      <header style={{ marginTop: 16, marginBottom: 24 }}>
        <h1
          style={{
            margin: 0,
            fontSize: 28,
            fontWeight: 800,
            letterSpacing: "-0.02em",
          }}
        >
          Change history: {template.name}
        </h1>
        <p
          style={{
            margin: "8px 0 0",
            color: "var(--brand-gray-admin)",
            fontSize: 14,
          }}
        >
          Every save / reset / pause / resume / test-send for this template.
          Showing the most recent {HISTORY_LIMIT} entries.
        </p>
      </header>

      {error ? <ReadUnavailable subject="template change history" /> : rows.length === 0 ? (
        <div
          style={{
            padding: 24,
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: 16,
            fontSize: 14,
            color: "var(--brand-gray-admin)",
          }}
        >
          No changes recorded yet. Edits made via the editor will appear here.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {rows.map((row) => (
            <HistoryEntry key={row.id} row={row} />
          ))}
        </div>
      )}
    </div>
  );
}

function HistoryEntry({ row }: { row: AuditRow }) {
  const actionLabel = humaniseAction(row.action);
  const accent = accentForAction(row.action);
  const timestamp = new Date(row.created_at).toLocaleString("en-GB");

  return (
    <article
      style={{
        padding: 20,
        background: "white",
        border: "1px solid var(--border)",
        borderRadius: 16,
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            padding: "3px 10px",
            borderRadius: 999,
            background: accent.bg,
            color: accent.fg,
          }}
        >
          {actionLabel}
        </span>
        <span style={{ fontSize: 13, color: "var(--brand-ink-admin)" }}>
          <strong>{row.actor_email ?? "(unknown actor)"}</strong>
        </span>
        <span
          style={{
            fontSize: 12,
            color: "var(--brand-gray-admin)",
            marginLeft: "auto",
          }}
        >
          {timestamp}
        </span>
      </header>

      {row.action === "email_template_test_send" && row.context ? (
        <p
          style={{
            margin: 0,
            fontSize: 13,
            color: "var(--brand-gray-admin)",
          }}
        >
          Sent to{" "}
          <code style={{ fontSize: 12 }}>
            {String((row.context as { recipient?: string }).recipient ?? "?")}
          </code>
        </p>
      ) : null}

      {(row.action === "email_template_disable" ||
        row.action === "email_template_enable") && (
        <p
          style={{
            margin: 0,
            fontSize: 13,
            color: "var(--brand-gray-admin)",
          }}
        >
          {row.action === "email_template_disable"
            ? "Sends paused. Any send() call is now a no-op (with a warn log)."
            : "Sends resumed."}
        </p>
      )}

      {(row.action === "email_template_save" ||
        row.action === "email_template_reset") && (
        <FieldDiffs before={row.before} after={row.after} />
      )}
    </article>
  );
}

function humaniseAction(action: string): string {
  switch (action) {
    case "email_template_save":
      return "Saved override";
    case "email_template_reset":
      return "Reset to default";
    case "email_template_disable":
      return "Paused sends";
    case "email_template_enable":
      return "Resumed sends";
    case "email_template_test_send":
      return "Test send";
    default:
      return action;
  }
}

function accentForAction(action: string): { bg: string; fg: string } {
  switch (action) {
    case "email_template_save":
      return { bg: "rgba(45, 91, 255, 0.08)", fg: "#1c4ee0" };
    case "email_template_reset":
      return { bg: "rgba(176, 0, 32, 0.08)", fg: "#b00020" };
    case "email_template_disable":
      return { bg: "rgba(176, 0, 32, 0.08)", fg: "#b00020" };
    case "email_template_enable":
      return { bg: "rgba(40, 167, 69, 0.1)", fg: "#1d6e2c" };
    case "email_template_test_send":
      return { bg: "rgba(12, 35, 72, 0.06)", fg: "var(--brand-navy)" };
    default:
      return { bg: "rgba(12, 35, 72, 0.06)", fg: "var(--brand-gray-admin)" };
  }
}

function FieldDiffs({
  before,
  after,
}: {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}) {
  const fields: Array<{ key: string; label: string }> = [
    { key: "subject", label: "Subject" },
    { key: "text_body", label: "Plain text" },
    { key: "html_body", label: "HTML" },
    { key: "disabled", label: "Paused" },
  ];

  const changedFields = fields.filter((f) => {
    const b = before?.[f.key];
    const a = after?.[f.key];
    return JSON.stringify(b) !== JSON.stringify(a);
  });

  if (changedFields.length === 0) {
    return (
      <p
        style={{
          margin: 0,
          fontSize: 13,
          color: "var(--brand-gray-admin)",
        }}
      >
        (No field-level differences recorded.)
      </p>
    );
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {changedFields.map((f) => {
        const b = before?.[f.key];
        const a = after?.[f.key];
        return (
          <details
            key={f.key}
            style={{
              padding: "8px 12px",
              background: "rgba(12,35,72,0.04)",
              borderRadius: 8,
              fontSize: 12,
            }}
          >
            <summary
              style={{
                cursor: "pointer",
                color: "var(--brand-ink-admin)",
                fontWeight: 700,
              }}
            >
              {f.label} changed
            </summary>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 10,
                marginTop: 10,
              }}
            >
              <DiffSide label="Before" value={b} />
              <DiffSide label="After" value={a} />
            </div>
          </details>
        );
      })}
    </div>
  );
}

function DiffSide({ label, value }: { label: string; value: unknown }) {
  const display =
    value === null || value === undefined
      ? "(code default)"
      : typeof value === "boolean"
        ? value
          ? "true"
          : "false"
        : typeof value === "string"
          ? value
          : JSON.stringify(value);
  return (
    <div>
      <div
        style={{
          fontSize: 10,
          fontWeight: 800,
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          color: "var(--brand-gray-admin)",
          marginBottom: 4,
        }}
      >
        {label}
      </div>
      <pre
        style={{
          margin: 0,
          padding: 10,
          background: "white",
          border: "1px solid var(--border)",
          borderRadius: 6,
          fontFamily:
            "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          fontSize: 11,
          lineHeight: 1.55,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          maxHeight: 240,
          overflow: "auto",
          color: "var(--brand-ink-admin)",
        }}
      >
        {display}
      </pre>
    </div>
  );
}
