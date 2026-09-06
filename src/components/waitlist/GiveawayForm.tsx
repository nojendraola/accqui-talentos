"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { joinWaitlistAction } from "@/app/waitlist-actions";
import {
  ADDRESS_MAX,
  EMAIL_MAX,
  FULL_NAME_MAX,
  GIVEAWAY_FIELDS,
  validateGiveawayEntry,
  type GiveawayField,
  type GiveawayFieldErrors,
} from "@/lib/waitlist/giveaway";
import { InstagramHandleLink } from "./InstagramHandleLink";
import { CheckIcon, GiftIcon } from "./GiveawayIcons";

// The elevated "Get early access" card: four required fields, the Instagram
// info bar, one primary CTA. Validation runs here first (same pure module the
// server uses) so errors appear inline without a round trip; the server
// re-validates and its field errors are rendered the same way.

type Status = "idle" | "submitting" | "success" | "error";
type Values = Record<GiveawayField, string>;

const FIELD_META: Record<
  GiveawayField,
  {
    label: string;
    placeholder: string;
    autoComplete: string;
    type: "text" | "email";
    inputMode?: "email" | "text";
    maxLength: number;
  }
> = {
  fullName: { label: "Full name", placeholder: "Your full name", autoComplete: "name", type: "text", maxLength: FULL_NAME_MAX },
  email: { label: "Email address", placeholder: "you@example.com", autoComplete: "email", type: "email", inputMode: "email", maxLength: EMAIL_MAX },
  address: { label: "Address", placeholder: "Your home address", autoComplete: "street-address", type: "text", maxLength: ADDRESS_MAX },
  instagramHandle: { label: "Instagram handle", placeholder: "@yourhandle", autoComplete: "off", type: "text", maxLength: 64 },
};

const EMPTY: Values = { fullName: "", email: "", address: "", instagramHandle: "" };

export function GiveawayForm() {
  const uid = useId();
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<GiveawayFieldErrors>({});
  const [status, setStatus] = useState<Status>("idle");
  const inputs = useRef<Partial<Record<GiveawayField, HTMLInputElement | null>>>({});
  // Ref, not state: a second click in the same tick must see the lock.
  const pending = useRef(false);

  function focusFirstError(errs: GiveawayFieldErrors) {
    const first = GIVEAWAY_FIELDS.find((f) => errs[f]);
    if (first) inputs.current[first]?.focus();
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;

    const local = validateGiveawayEntry(values);
    if (!local.ok) {
      setErrors(local.fieldErrors);
      setStatus("idle");
      focusFirstError(local.fieldErrors);
      return;
    }

    pending.current = true;
    setStatus("submitting");
    setErrors({});
    try {
      const res = await joinWaitlistAction({
        fullName: values.fullName,
        email: values.email,
        address: values.address,
        instagramHandle: values.instagramHandle,
        source: "waitlist-giveaway",
      });
      if (res.ok) {
        setStatus("success");
      } else if (res.reason === "validation") {
        setErrors(res.fieldErrors);
        setStatus("idle");
        focusFirstError(res.fieldErrors);
      } else {
        setStatus("error");
      }
    } catch {
      setStatus("error");
    } finally {
      pending.current = false;
    }
  }

  const headingId = `${uid}-heading`;
  const noteId = `${uid}-ig-note`;
  const submitting = status === "submitting";

  return (
    <section className="gw-card" id="waitlist-form" tabIndex={-1} aria-labelledby={headingId}>
      <p className="gw-eyebrow">Join the Accqui waitlist</p>
      <h2 id={headingId} className="gw-card__title">Get early access</h2>
      <p className="gw-card__copy">
        Enter your details and Instagram handle. To qualify, follow <InstagramHandleLink /> and
        tag 2 people in the giveaway-post comments.
      </p>

      {status === "success" ? (
        <div className="gw-banner gw-banner--success" role="status" aria-live="polite">
          <CheckIcon size={20} className="gw-banner__icon" />
          <div>
            <p className="gw-banner__title">You&apos;re on the list &mdash; entry received.</p>
            <p className="gw-banner__body">
              To complete it, follow <InstagramHandleLink /> and tag 2 people in the giveaway-post
              comments. We&apos;ll use your Instagram handle to check the follow before the draw, so
              verification stays pending until then.
            </p>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="gw-form" aria-busy={submitting}>
          <div className="gw-fields">
            {GIVEAWAY_FIELDS.map((field) => {
              const meta = FIELD_META[field];
              const id = `${uid}-${field}`;
              const errorId = `${id}-error`;
              const error = errors[field];
              const describedBy =
                [error ? errorId : null, field === "instagramHandle" ? noteId : null]
                  .filter(Boolean)
                  .join(" ") || undefined;
              return (
                <div key={field} className="gw-fieldwrap">
                  <label htmlFor={id} className={`gw-field${error ? " gw-field--error" : ""}`}>
                    <span className="gw-field__label">{meta.label}</span>
                    <input
                      id={id}
                      name={field}
                      type={meta.type}
                      inputMode={meta.inputMode}
                      autoComplete={meta.autoComplete}
                      autoCapitalize={field === "instagramHandle" || field === "email" ? "none" : undefined}
                      spellCheck={field === "instagramHandle" || field === "email" ? false : undefined}
                      placeholder={meta.placeholder}
                      maxLength={meta.maxLength}
                      value={values[field]}
                      onChange={(e) => {
                        const next = e.target.value;
                        setValues((v) => ({ ...v, [field]: next }));
                      }}
                      ref={(el) => {
                        inputs.current[field] = el;
                      }}
                      className="gw-field__input"
                      required
                      aria-required="true"
                      aria-invalid={error ? true : undefined}
                      aria-describedby={describedBy}
                    />
                  </label>
                  {error ? (
                    <p id={errorId} className="play-field__error gw-field__error">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>

          <p id={noteId} className="gw-note">
            <GiftIcon size={18} className="gw-note__icon" />
            <span>Instagram handle used to verify your follow</span>
          </p>

          <button
            type="submit"
            className="play-btn play-btn-primary gw-submit"
            disabled={submitting}
            aria-disabled={submitting}
          >
            {submitting ? "Joining…" : "Join waitlist & enter draw"}
          </button>

          {/* Reserved line so status text never shifts the layout. */}
          <div className="gw-statusline">
            <span className="gw-status" role="status" aria-live="polite">
              {submitting ? "Submitting your entry…" : ""}
            </span>
            {status === "error" ? (
              <span className="gw-status gw-status--error" role="alert">
                That didn&apos;t go through. Please try again, or email{" "}
                <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
              </span>
            ) : null}
          </div>

          <p className="gw-notice">
            We use your Instagram handle only to verify the follow requirement.{" "}
            <Link href="/privacy">Privacy Notice</Link> and{" "}
            <Link href="/giveaway-terms">giveaway terms</Link> apply.
          </p>
        </form>
      )}
    </section>
  );
}
