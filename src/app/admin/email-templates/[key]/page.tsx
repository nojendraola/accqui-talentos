// Individual email template preview + editor — admin sees the rendered
// subject, HTML body (in an iframe), and plain-text version of any template
// using sample variables, then can override the subject/body, pause sends,
// or send a test via the EmailTemplateEditor below.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  EMAIL_TEMPLATES,
  type EmailTemplateKey,
  buildSampleVars,
  getTemplate,
} from "@/lib/email/templates";
import { getOverride, renderWithOverrides } from "@/lib/email/template-loader";
import { requireAdmin } from "@/lib/admin/guards";
import { EmailTemplateEditor } from "@/components/admin/EmailTemplateEditor";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Template preview",
  robots: { index: false, follow: false },
};

const VALID_KEYS: EmailTemplateKey[] = Object.keys(EMAIL_TEMPLATES) as EmailTemplateKey[];

export default async function TemplatePreviewPage({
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
  const sampleVars = buildSampleVars(template);
  const defaultRendered = template.render(sampleVars);

  // Admin email for default send-test recipient + any saved override.
  const adminCtx = await requireAdmin();
  const override = await getOverride(typedKey);
  // What the user would actually receive right now (with overrides applied):
  const livePreview = await renderWithOverrides(typedKey, sampleVars);

  // Encode the HTML so we can use it as a data: URL for the iframe.
  // livePreview is null when the template is disabled — fall back to defaults
  // for the preview iframe (just for showing the admin what it WOULD be).
  const previewSource = livePreview ?? defaultRendered;
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(previewSource.html)}`;
  const hasSavedOverride =
    override !== null &&
    (override.subject !== null ||
      override.text_body !== null ||
      override.html_body !== null);
  const isDisabled = override?.disabled ?? false;

  return (
    <div>
      <Link
        href="/admin/email-templates"
        style={{
          fontSize: 13,
          color: "var(--brand-gold)",
          textDecoration: "none",
          fontWeight: 700,
        }}
      >
        ← All templates
      </Link>

      <header style={{ marginTop: 16, marginBottom: 24 }}>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]" style={{ margin: 0 }}>
            {template.name}
          </h1>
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
          <code
            style={{
              fontSize: 12,
              color: "var(--brand-gray-admin)",
            }}
          >
            key: {template.key}
          </code>
        </div>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {template.description}
        </p>
        <p
          style={{
            margin: "4px 0 0",
            color: "var(--brand-gray-admin)",
            fontSize: 13,
          }}
        >
          <strong>Triggered:</strong> {template.when}
        </p>
      </header>

      {/* Status banners */}
      {isDisabled && (
        <section
          style={{
            marginBottom: 16,
            padding: "14px 18px",
            background: "rgba(176, 0, 32, 0.08)",
            border: "1px solid rgba(176, 0, 32, 0.3)",
            borderRadius: 12,
            fontSize: 14,
            color: "#b00020",
          }}
        >
          <strong>⏸ Sends are paused for this template.</strong> All callers
          will be no-op&apos;d (with a warn-level log) until you re-enable it
          via the editor below.
        </section>
      )}
      {hasSavedOverride && (
        <section
          style={{
            marginBottom: 24,
            padding: "14px 18px",
            background: "rgba(40, 167, 69, 0.08)",
            border: "1px solid rgba(40, 167, 69, 0.3)",
            borderRadius: 12,
            fontSize: 14,
            color: "#1d6e2c",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <div>
            <strong>This template has a saved override.</strong> Below shows
            what recipients will actually get. The code default is hidden
            inside the editor as placeholder text.{" "}
            {override?.updated_at && (
              <>Last updated: {new Date(override.updated_at).toLocaleString("en-GB")}.</>
            )}
          </div>
          <Link
            href={`/admin/email-templates/${typedKey}/history`}
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: "#1d6e2c",
              textDecoration: "underline",
              whiteSpace: "nowrap",
            }}
          >
            View change history →
          </Link>
        </section>
      )}
      {!hasSavedOverride && !isDisabled && (
        <section
          style={{
            marginBottom: 24,
            padding: "10px 16px",
            background: "rgba(12,35,72,0.04)",
            borderRadius: 12,
            fontSize: 13,
            color: "var(--brand-gray-admin)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <span>Currently using the code default. No override saved.</span>
          <Link
            href={`/admin/email-templates/${typedKey}/history`}
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: "var(--brand-gold)",
              textDecoration: "underline",
              whiteSpace: "nowrap",
            }}
          >
            View change history →
          </Link>
        </section>
      )}

      {/* Subject (live — reflects override if any) */}
      <section style={{ marginBottom: 24 }}>
        <h2 style={sectionHeading}>
          Subject line {hasSavedOverride && override?.subject != null ? "(overridden)" : "(default)"}
        </h2>
        <div
          style={{
            padding: "12px 18px",
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: 12,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 14,
          }}
        >
          {previewSource.subject}
        </div>
      </section>

      {/* Variables */}
      <section style={{ marginBottom: 24 }}>
        <h2 style={sectionHeading}>Variables ({template.variables.length})</h2>
        {template.variables.length === 0 ? (
          <p style={{ color: "var(--brand-gray-admin)", fontSize: 14 }}>
            This template uses no variables. It&apos;s the same for every recipient.
          </p>
        ) : (
          <div
            style={{
              background: "white",
              border: "1px solid var(--border)",
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "rgba(12,35,72,0.04)" }}>
                  <th
                    style={{
                      textAlign: "left",
                      padding: "10px 16px",
                      fontSize: 12,
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "var(--brand-gray-admin)",
                    }}
                  >
                    Name
                  </th>
                  <th
                    style={{
                      textAlign: "left",
                      padding: "10px 16px",
                      fontSize: 12,
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "var(--brand-gray-admin)",
                    }}
                  >
                    Description
                  </th>
                  <th
                    style={{
                      textAlign: "left",
                      padding: "10px 16px",
                      fontSize: 12,
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "var(--brand-gray-admin)",
                    }}
                  >
                    Sample value
                  </th>
                </tr>
              </thead>
              <tbody>
                {template.variables.map((v) => (
                  <tr
                    key={v.name}
                    style={{ borderTop: "1px solid var(--border)" }}
                  >
                    <td
                      style={{
                        padding: "10px 16px",
                        fontFamily:
                          "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                        fontSize: 13,
                        fontWeight: 700,
                      }}
                    >
                      {v.name}
                    </td>
                    <td
                      style={{
                        padding: "10px 16px",
                        fontSize: 13,
                        color: "var(--brand-gray-admin)",
                      }}
                    >
                      {v.description}
                    </td>
                    <td
                      style={{
                        padding: "10px 16px",
                        fontFamily:
                          "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                        fontSize: 12,
                        color: "var(--brand-ink-admin)",
                      }}
                    >
                      <SampleValueCell value={v.sample} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* HTML preview */}
      <section style={{ marginBottom: 24 }}>
        <h2 style={sectionHeading}>HTML preview (rendered with sample values)</h2>
        <div
          style={{
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: 16,
          }}
        >
          <iframe
            src={dataUrl}
            title={`Preview: ${template.name}`}
            style={{
              width: "100%",
              minHeight: 640,
              border: "none",
              borderRadius: 8,
              background: "white",
            }}
          />
        </div>
      </section>

      {/* Plain-text preview (live — reflects override if any) */}
      <section style={{ marginBottom: 24 }}>
        <h2 style={sectionHeading}>Plain-text version (fallback for non-HTML mail clients)</h2>
        <pre
          style={{
            margin: 0,
            padding: 18,
            background: "white",
            border: "1px solid var(--border)",
            borderRadius: 12,
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 13,
            lineHeight: 1.55,
            whiteSpace: "pre-wrap",
            color: "var(--brand-ink-admin)",
            maxHeight: 480,
            overflow: "auto",
          }}
        >
          {previewSource.text}
        </pre>
      </section>

      {/* Editor — admin can override subject + body + html + pause sends */}
      <EmailTemplateEditor
        templateKey={typedKey}
        initialSubject={override?.subject ?? ""}
        initialTextBody={override?.text_body ?? ""}
        initialHtmlBody={override?.html_body ?? ""}
        initialDisabled={isDisabled}
        adminEmail={adminCtx.email}
        defaults={{
          subject: defaultRendered.subject,
          text: defaultRendered.text,
          html: defaultRendered.html,
        }}
        hasSavedOverride={hasSavedOverride}
      />
    </div>
  );
}

const sectionHeading: React.CSSProperties = {
  margin: "0 0 10px",
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  color: "var(--brand-gold)",
};

function SampleValueCell({ value }: { value: unknown }) {
  if (Array.isArray(value)) {
    return (
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
        {value.map((v, i) => (
          <li key={i}>{String(v).slice(0, 80)}</li>
        ))}
      </ul>
    );
  }
  const s = String(value);
  return <span>{s.length > 80 ? `${s.slice(0, 78)}…` : s}</span>;
}
