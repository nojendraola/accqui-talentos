"use client";

// /admin/email-templates/[key] editor — admin/super-admin can override the
// subject/text/HTML for any transactional email + pause sends entirely.
// Variable interpolation uses {{name}} placeholders.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  saveTemplateOverrideAction,
  resetTemplateOverrideAction,
  sendTestEmailAction,
  previewWithDraftAction,
  toggleTemplateDisabledAction,
  type SaveResult,
} from "@/app/admin/email-templates/actions";

interface Props {
  templateKey: string;
  initialSubject: string;
  initialTextBody: string;
  initialHtmlBody: string;
  /** True if this template is currently paused via the disabled flag. */
  initialDisabled: boolean;
  /** Admin's email (default recipient for send-test). */
  adminEmail: string;
  /** Default rendered values from code (shown in placeholder text + diff). */
  defaults: { subject: string; text: string; html: string };
  /** True if any override field is currently saved. */
  hasSavedOverride: boolean;
}

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

export function EmailTemplateEditor({
  templateKey,
  initialSubject,
  initialTextBody,
  initialHtmlBody,
  initialDisabled,
  adminEmail,
  defaults,
  hasSavedOverride,
}: Props) {
  const router = useRouter();

  const [subject, setSubject] = useState(initialSubject);
  const [textBody, setTextBody] = useState(initialTextBody);
  const [htmlBody, setHtmlBody] = useState(initialHtmlBody);
  const [disabled, setDisabled] = useState(initialDisabled);

  const [saveStatus, setSaveStatus] = useState<Status>({ kind: "idle" });
  const [testStatus, setTestStatus] = useState<Status>({ kind: "idle" });
  const [disableStatus, setDisableStatus] = useState<Status>({ kind: "idle" });
  const [testRecipient, setTestRecipient] = useState(adminEmail);
  const [showDiff, setShowDiff] = useState(false);

  const [preview, setPreview] = useState<{
    subject: string;
    text: string;
    html: string;
  } | null>(null);

  const [, startTransition] = useTransition();

  function applyResult(setter: (s: Status) => void, r: SaveResult) {
    setter(r.ok ? { kind: "ok", message: r.message } : { kind: "error", message: r.message });
  }

  function onSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saveStatus.kind === "saving") return;
    setSaveStatus({ kind: "saving" });
    startTransition(async () => {
      const r = await saveTemplateOverrideAction(templateKey, {
        subject,
        textBody,
        htmlBody,
      });
      applyResult(setSaveStatus, r);
      if (r.ok) router.refresh();
    });
  }

  function onReset() {
    if (saveStatus.kind === "saving") return;
    if (
      !window.confirm(
        "Reset all overrides for this template? Future emails will use the code default.",
      )
    )
      return;
    setSaveStatus({ kind: "saving" });
    startTransition(async () => {
      const r = await resetTemplateOverrideAction(templateKey);
      applyResult(setSaveStatus, r);
      if (r.ok) {
        setSubject("");
        setTextBody("");
        setHtmlBody("");
        setDisabled(false);
        router.refresh();
      }
    });
  }

  function onToggleDisabled() {
    if (disableStatus.kind === "saving") return;
    const wantToDisable = !disabled;
    if (
      wantToDisable &&
      !window.confirm(
        "Pause this email template? Any send call will be skipped (with a warn-level log) until you re-enable it.",
      )
    )
      return;
    setDisableStatus({ kind: "saving" });
    startTransition(async () => {
      const r = await toggleTemplateDisabledAction(templateKey, wantToDisable);
      applyResult(setDisableStatus, r);
      if (r.ok) {
        setDisabled(wantToDisable);
        router.refresh();
      }
    });
  }

  function onPreview() {
    startTransition(async () => {
      const r = await previewWithDraftAction(templateKey, {
        subject,
        textBody,
        htmlBody,
      });
      if (r.ok) {
        setPreview({ subject: r.subject, text: r.text, html: r.html });
      } else {
        setPreview(null);
      }
    });
  }

  function onSendTest(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (testStatus.kind === "saving") return;
    setTestStatus({ kind: "saving" });
    startTransition(async () => {
      const r = await sendTestEmailAction(templateKey, testRecipient);
      applyResult(setTestStatus, r);
    });
  }

  const previewDataUrl = preview
    ? `data:text/html;charset=utf-8,${encodeURIComponent(preview.html)}`
    : null;

  return (
    <section
      style={{
        background: "white",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius-card)",
        padding: 24,
        marginTop: 24,
      }}
    >
      {/* ── Pause / Resume control + status banner ──────────────────────── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 16,
          padding: "12px 16px",
          background: disabled ? "rgba(176, 0, 32, 0.08)" : "rgba(12,35,72,0.04)",
          border: `1px solid ${disabled ? "rgba(176, 0, 32, 0.3)" : "var(--border)"}`,
          borderRadius: 12,
        }}
      >
        <div>
          <strong
            style={{
              fontSize: 14,
              color: disabled ? "#b00020" : "var(--brand-ink-admin)",
            }}
          >
            {disabled ? "Sends paused" : "Sends active"}
          </strong>
          <p
            style={{
              margin: "4px 0 0",
              fontSize: 12,
              color: "var(--brand-gray-admin)",
              lineHeight: 1.5,
            }}
          >
            {disabled
              ? "This template is currently paused — any call to send it will be skipped with a warn-level log. Toggle to resume."
              : "Pause sends without redeploying. Useful when copy is broken or a flow is mid-investigation."}
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleDisabled}
          disabled={disableStatus.kind === "saving"}
          style={{
            ...btn,
            background: disabled ? "var(--brand-gold)" : "white",
            color: disabled ? "var(--brand-navy)" : "#b00020",
            borderColor: disabled ? "var(--brand-gold)" : "#b00020",
            fontWeight: 700,
            ...(disableStatus.kind === "saving" ? btnDisabled : {}),
          }}
        >
          {disableStatus.kind === "saving"
            ? "Working…"
            : disabled
              ? "Resume sends"
              : "Pause sends"}
        </button>
      </div>
      {disableStatus.kind === "error" && (
        <p role="alert" style={alertError}>
          {disableStatus.message}
        </p>
      )}
      {disableStatus.kind === "ok" && (
        <p role="status" aria-live="polite" style={alertOk}>
          ✓ {disableStatus.message}
        </p>
      )}

      <h2
        style={{
          margin: "8px 0 0",
          fontSize: 18,
          fontWeight: 700,
          color: "var(--brand-ink-admin)",
        }}
      >
        Edit overrides
      </h2>
      <p
        style={{
          margin: "8px 0 16px",
          color: "var(--brand-gray-admin)",
          fontSize: 13,
          lineHeight: 1.6,
        }}
      >
        Leave a field empty to keep the code default. Use{" "}
        <code style={{ fontSize: 12 }}>{"{{variableName}}"}</code> placeholders
        — they&apos;ll be substituted at send time. Array variables (e.g.{" "}
        <code style={{ fontSize: 12 }}>{"{{strengths}}"}</code>) render as a
        bulleted list in plain text. <code style={{ fontSize: 12 }}>{"<script>"}</code>,{" "}
        <code style={{ fontSize: 12 }}>{"<iframe>"}</code> and{" "}
        <code style={{ fontSize: 12 }}>on*=</code> handlers are stripped on save.
      </p>

      <div style={{ marginBottom: 16 }}>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
            color: "var(--brand-gray-admin)",
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={showDiff}
            onChange={(e) => setShowDiff(e.target.checked)}
          />
          Compare with code default (show defaults under each field)
        </label>
      </div>

      <form onSubmit={onSave}>
        <FieldWithDiff
          id={`edit-${templateKey}-subject`}
          label="Subject line override"
          help="Plain text. Empty = use code default."
          rows={1}
          value={subject}
          onChange={setSubject}
          placeholder={defaults.subject}
          showDiff={showDiff}
          codeDefault={defaults.subject}
        />
        <FieldWithDiff
          id={`edit-${templateKey}-text`}
          label="Plain-text body override"
          help="Plain text, fallback for non-HTML mail clients. Empty = use code default."
          rows={10}
          value={textBody}
          onChange={setTextBody}
          placeholder={defaults.text}
          showDiff={showDiff}
          codeDefault={defaults.text}
        />
        <FieldWithDiff
          id={`edit-${templateKey}-html`}
          label="HTML body override"
          help='Raw HTML — your responsibility to be valid. Use inline styles only (most email clients strip <style>). Empty = use code default. Script tags + on* handlers are stripped on save as defence-in-depth.'
          rows={14}
          value={htmlBody}
          onChange={setHtmlBody}
          placeholder={defaults.html.slice(0, 800) + "…"}
          monoFont
          showDiff={showDiff}
          codeDefault={defaults.html}
        />

        <div
          style={{
            display: "flex",
            gap: 10,
            flexWrap: "wrap",
            marginTop: 8,
          }}
        >
          <button
            type="submit"
            disabled={saveStatus.kind === "saving"}
            style={{
              ...btn,
              background: "var(--brand-navy)",
              color: "white",
              borderColor: "var(--brand-navy)",
              ...(saveStatus.kind === "saving" ? btnDisabled : {}),
            }}
          >
            {saveStatus.kind === "saving" ? "Saving…" : "Save changes"}
          </button>
          <button
            type="button"
            onClick={onPreview}
            disabled={saveStatus.kind === "saving"}
            style={{
              ...btn,
              ...(saveStatus.kind === "saving" ? btnDisabled : {}),
            }}
          >
            Preview draft
          </button>
          {hasSavedOverride && (
            <button
              type="button"
              onClick={onReset}
              disabled={saveStatus.kind === "saving"}
              style={{
                ...btn,
                color: "#b00020",
                borderColor: "#b00020",
                ...(saveStatus.kind === "saving" ? btnDisabled : {}),
              }}
            >
              Reset to code default
            </button>
          )}
        </div>

        {saveStatus.kind === "error" && (
          <p role="alert" style={alertError}>
            {saveStatus.message}
          </p>
        )}
        {saveStatus.kind === "ok" && (
          <p role="status" aria-live="polite" style={alertOk}>
            ✓ {saveStatus.message}
          </p>
        )}
      </form>

      {preview && previewDataUrl && (
        <div style={{ marginTop: 28 }}>
          <h3 style={sectionHeading}>Preview (draft)</h3>
          <div style={previewBox}>
            <div style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 13 }}>Subject:</strong>{" "}
              <code style={{ fontSize: 13 }}>{preview.subject}</code>
            </div>
            <iframe
              src={previewDataUrl}
              title="Draft preview"
              style={{
                width: "100%",
                minHeight: 480,
                border: "none",
                borderRadius: 8,
                background: "white",
              }}
            />
            <details style={{ marginTop: 12 }}>
              <summary
                style={{
                  cursor: "pointer",
                  fontSize: 13,
                  color: "var(--brand-gray-admin)",
                }}
              >
                Plain-text version
              </summary>
              <pre
                style={{
                  ...textPreview,
                  marginTop: 8,
                }}
              >
                {preview.text}
              </pre>
            </details>
          </div>
        </div>
      )}

      {/* Send-test form */}
      <div style={{ marginTop: 28 }}>
        <h3 style={sectionHeading}>Send a test</h3>
        <p
          style={{
            margin: "6px 0 12px",
            fontSize: 13,
            color: "var(--brand-gray-admin)",
            lineHeight: 1.55,
          }}
        >
          Renders the template using the SAVED override (not the unsaved
          draft) + sample variable values, and emails it. Sender:{" "}
          <code style={{ fontSize: 12 }}>hello@mail.accqui.com</code>.{" "}
          {disabled && (
            <strong style={{ color: "#b00020" }}>
              This template is currently paused — re-enable it before
              sending a test.
            </strong>
          )}
        </p>
        <form
          onSubmit={onSendTest}
          style={{
            display: "flex",
            gap: 10,
            flexWrap: "wrap",
            alignItems: "flex-end",
          }}
        >
          <label
            htmlFor={`send-test-${templateKey}-to`}
            style={{ display: "block", flex: "1 1 240px" }}
          >
            <span
              style={{
                display: "block",
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: "var(--brand-gray-admin)",
                marginBottom: 6,
              }}
            >
              Send to
            </span>
            <input
              id={`send-test-${templateKey}-to`}
              type="email"
              required
              autoComplete="email"
              value={testRecipient}
              onChange={(e) => setTestRecipient(e.target.value)}
              style={inputStyle}
            />
          </label>
          <button
            type="submit"
            disabled={testStatus.kind === "saving" || disabled}
            style={{
              ...btn,
              background: "var(--brand-gold)",
              color: "var(--brand-navy)",
              borderColor: "var(--brand-gold)",
              fontWeight: 700,
              ...(testStatus.kind === "saving" || disabled ? btnDisabled : {}),
            }}
          >
            {testStatus.kind === "saving" ? "Sending…" : "Send test"}
          </button>
        </form>
        {testStatus.kind === "error" && (
          <p role="alert" style={alertError}>
            {testStatus.message}
          </p>
        )}
        {testStatus.kind === "ok" && (
          <p role="status" aria-live="polite" style={alertOk}>
            ✓ {testStatus.message}
          </p>
        )}
      </div>
    </section>
  );
}

function FieldWithDiff({
  id,
  label,
  help,
  rows,
  value,
  onChange,
  placeholder,
  monoFont = false,
  showDiff,
  codeDefault,
}: {
  id: string;
  label: string;
  help: string;
  rows: number;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  monoFont?: boolean;
  showDiff: boolean;
  codeDefault: string;
}) {
  return (
    <div style={{ marginBottom: 18 }}>
      <label
        htmlFor={id}
        style={{
          display: "block",
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color: "var(--brand-gray-admin)",
          marginBottom: 4,
        }}
      >
        {label}
      </label>
      <p
        style={{
          margin: "0 0 6px",
          fontSize: 12,
          color: "var(--brand-gray-admin)",
          lineHeight: 1.45,
        }}
      >
        {help}
      </p>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck={!monoFont}
        style={{
          ...inputStyle,
          fontFamily: monoFont
            ? "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
            : inputStyle.fontFamily,
          fontSize: monoFont ? 12 : 14,
          lineHeight: 1.55,
          width: "100%",
          minHeight: rows === 1 ? 40 : rows * 18 + 20,
          resize: "vertical",
        }}
      />
      {showDiff && (
        <details
          open
          style={{
            marginTop: 8,
            padding: "8px 12px",
            background: "rgba(12,35,72,0.04)",
            borderRadius: 8,
            fontSize: 12,
          }}
        >
          <summary
            style={{
              cursor: "pointer",
              color: "var(--brand-gray-admin)",
              fontWeight: 600,
            }}
          >
            Code default
          </summary>
          <pre
            style={{
              margin: "8px 0 0",
              padding: 10,
              background: "white",
              border: "1px solid var(--border)",
              borderRadius: 6,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
              fontSize: 11,
              lineHeight: 1.55,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 200,
              overflow: "auto",
            }}
          >
            {codeDefault}
          </pre>
        </details>
      )}
    </div>
  );
}

// ─── Style constants ─────────────────────────────────────────────────────

const btn: React.CSSProperties = {
  padding: "10px 18px",
  fontSize: 14,
  fontWeight: 600,
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--border)",
  background: "white",
  color: "var(--brand-ink-admin)",
  cursor: "pointer",
};

// Spread into any button's style while it is disabled — makes the disabled
// state visible (dimmed) and stops the pointer cursor inviting rage-clicks.
const btnDisabled: React.CSSProperties = {
  opacity: 0.55,
  cursor: "not-allowed",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px 12px",
  fontSize: 14,
  fontFamily: "inherit",
  background: "white",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-md)",
  color: "var(--brand-ink-admin)",
};

const sectionHeading: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  color: "var(--brand-gold)",
};

const previewBox: React.CSSProperties = {
  marginTop: 10,
  padding: 16,
  background: "rgba(12,35,72,0.04)",
  border: "1px solid var(--border)",
  borderRadius: 12,
};

const textPreview: React.CSSProperties = {
  margin: 0,
  padding: 14,
  background: "white",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 12,
  lineHeight: 1.55,
  whiteSpace: "pre-wrap",
  color: "var(--brand-ink-admin)",
  maxHeight: 320,
  overflow: "auto",
};

const alertError: React.CSSProperties = {
  margin: "12px 0 0",
  padding: "10px 14px",
  background: "rgba(176, 0, 32, 0.08)",
  border: "1px solid rgba(176, 0, 32, 0.3)",
  borderRadius: 8,
  color: "#b00020",
  fontSize: 13,
  fontWeight: 600,
};

const alertOk: React.CSSProperties = {
  margin: "12px 0 0",
  padding: "10px 14px",
  background: "rgba(40, 167, 69, 0.08)",
  border: "1px solid rgba(40, 167, 69, 0.3)",
  borderRadius: 8,
  color: "#1d6e2c",
  fontSize: 13,
  fontWeight: 600,
};
