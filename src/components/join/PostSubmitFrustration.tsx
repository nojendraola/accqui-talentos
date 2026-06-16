"use client";

// Optional post-submission reflection on /join/apply/submitted:
// "what's one thing in everyday life that frustrates you that most people accept?"
//
// The just-submitted applicant id is stashed in sessionStorage by FlowEngine
// (before it clears the draft key and routes here). If it's absent — a fresh
// tab, a direct visit, or a reload after the session ended — this renders
// nothing, so the page degrades gracefully. The id is read via
// useSyncExternalStore (the repo's SSR-safe client-only pattern, mirroring
// CookieBanner) so there's no setState-in-effect and no hydration mismatch.
// The answer persists via a dedicated server action that only writes the single
// hard-coded "everyday_frustration" key on an already-submitted row.

import { useState, useSyncExternalStore } from "react";
import { savePostSubmitFrustration } from "@/app/join/apply/draft-actions";

const AID_KEY = "accqui_post_submit_aid";

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}
function getSnapshot(): string | null {
  try {
    return sessionStorage.getItem(AID_KEY);
  } catch {
    return null;
  }
}
function getServerSnapshot(): string | null {
  return null;
}

type Status = "idle" | "saving" | "saved" | "error";

export function PostSubmitFrustration() {
  const applicantId = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<Status>("idle");

  if (!applicantId) return null;

  async function save() {
    if (status === "saving" || !applicantId) return;
    const text = value.trim();
    if (!text) return;
    setStatus("saving");
    try {
      const res = await savePostSubmitFrustration(applicantId, text);
      setStatus(res.ok ? "saved" : "error");
    } catch {
      setStatus("error");
    }
  }

  return (
    <section className="play-done__card" aria-label="One more thing">
      <h2 className="play-done__card-title">Before you go</h2>
      <p>
        What&apos;s one thing in everyday life that frustrates you that most
        people simply accept? (Optional — but we read every answer.)
      </p>

      {status === "saved" ? (
        <p style={{ marginTop: 4, color: "var(--ink)" }}>
          Thanks — noted.{" "}
          <button
            type="button"
            onClick={() => setStatus("idle")}
            style={{
              background: "none",
              border: 0,
              padding: 0,
              font: "inherit",
              color: "var(--blue-ink)",
              fontWeight: 600,
              textDecoration: "underline",
              cursor: "pointer",
            }}
          >
            Edit
          </button>
        </p>
      ) : (
        <>
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            rows={4}
            maxLength={5000}
            placeholder="Whatever comes to mind…"
            style={{
              width: "100%",
              boxSizing: "border-box",
              marginTop: 8,
              fontSize: 16,
              fontFamily: "var(--font-sans, inherit)",
              padding: "12px 14px",
              borderRadius: "var(--r-input, 12px)",
              border: "1px solid rgba(17,17,17,0.14)",
              background: "#fff",
              color: "var(--ink)",
            }}
          />
          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 12 }}>
            <button
              type="button"
              onClick={save}
              disabled={status === "saving" || !value.trim()}
              className="play-btn play-btn-primary"
            >
              {status === "saving" ? "Sending…" : "Send"}
            </button>
            {status === "error" && (
              <span role="alert" style={{ fontSize: 14, color: "var(--error)" }}>
                Couldn&apos;t save — try again.
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
