"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { joinWaitlistAction } from "@/app/waitlist-actions";
import { AddressLookup } from "@/components/address/AddressLookup";
import {
  EMAIL_MAX,
  FULL_NAME_MAX,
  INSTAGRAM_ACCOUNT,
  validateGiveawayEntry,
  type GiveawayField,
  type GiveawayFieldErrors,
} from "@/lib/waitlist/giveaway";
import { InstagramHandleLink } from "./InstagramHandleLink";
import { CheckIcon, GiftIcon, InstagramIcon, MailIcon, UserIcon } from "./GiveawayIcons";

// The elevated "Get early access" card: name, email, postcode -> select your
// address (the same AddressLookup the renting-review flow uses), Instagram
// handle, the Instagram info bar, one primary CTA.
//
// Feel: the card answers as you go. A four-segment meter fills as each field
// becomes valid, a field earns a tick once you leave it complete, an incomplete
// field only complains once you have left it, Enter walks to the next field on a
// phone keyboard, and the success state hands you the two remaining steps
// instead of a paragraph. Validation is the pure module the server also uses,
// so what the meter calls "done" is exactly what the server will accept.

type Status = "idle" | "submitting" | "success" | "error";
type Values = Record<GiveawayField, string>;
type TextField = Exclude<GiveawayField, "postcode" | "address">;
type Step = TextField | "address";

const FIELD_META: Record<
  TextField,
  {
    label: string;
    placeholder: string;
    autoComplete: string;
    type: "text" | "email";
    inputMode?: "email" | "text";
    enterKeyHint: "next" | "done";
    maxLength: number;
    Icon: typeof UserIcon;
  }
> = {
  fullName: { label: "Full name", placeholder: "Your full name", autoComplete: "name", type: "text", enterKeyHint: "next", maxLength: FULL_NAME_MAX, Icon: UserIcon },
  email: { label: "Email address", placeholder: "you@example.com", autoComplete: "email", type: "email", inputMode: "email", enterKeyHint: "next", maxLength: EMAIL_MAX, Icon: MailIcon },
  instagramHandle: { label: "Instagram handle", placeholder: "yourhandle", autoComplete: "off", type: "text", enterKeyHint: "done", maxLength: 64, Icon: InstagramIcon },
};

const STEPS: { key: Step; label: string }[] = [
  { key: "fullName", label: "Name" },
  { key: "email", label: "Email" },
  { key: "address", label: "Address" },
  { key: "instagramHandle", label: "Instagram" },
];

const EMPTY: Values = { fullName: "", email: "", postcode: "", address: "", instagramHandle: "" };

/** Which steps the shared validator would accept right now. */
function completedSteps(values: Values): Record<Step, boolean> {
  const result = validateGiveawayEntry(values);
  const errs: GiveawayFieldErrors = result.ok ? {} : result.fieldErrors;
  return {
    fullName: !errs.fullName,
    email: !errs.email,
    address: !errs.postcode && !errs.address,
    instagramHandle: !errs.instagramHandle,
  };
}

function meterText(done: number): string {
  if (done === 0) return "Takes about a minute";
  if (done === STEPS.length) return "Ready to enter";
  return `${done} of ${STEPS.length} done`;
}

export function GiveawayForm() {
  const uid = useId();
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<GiveawayFieldErrors>({});
  const [touched, setTouched] = useState<Partial<Record<TextField, boolean>>>({});
  const [status, setStatus] = useState<Status>("idle");
  const inputs = useRef<Partial<Record<TextField, HTMLInputElement | null>>>({});
  const lookupRef = useRef<HTMLDivElement | null>(null);
  // Ref, not state: a second click in the same tick must see the lock.
  const pending = useRef(false);

  const complete = completedSteps(values);
  const doneCount = STEPS.filter((s) => complete[s.key]).length;

  function clearError(field: GiveawayField) {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const rest = { ...prev };
      delete rest[field];
      return rest;
    });
  }

  function focusFirstError(errs: GiveawayFieldErrors) {
    if (errs.fullName) return inputs.current.fullName?.focus();
    if (errs.email) return inputs.current.email?.focus();
    if (errs.postcode || errs.address) return lookupRef.current?.querySelector("input")?.focus();
    if (errs.instagramHandle) return inputs.current.instagramHandle?.focus();
  }

  function focusAfter(field: TextField) {
    if (field === "fullName") inputs.current.email?.focus();
    else if (field === "email") lookupRef.current?.querySelector("input")?.focus();
  }

  function onAddressSelect(a: { full: string; postcode: string; area: string }) {
    setValues((v) => ({ ...v, address: a.full, postcode: a.postcode }));
    clearError("postcode");
    clearError("address");
  }

  // Leaving a field you have started is the moment to say what is wrong with
  // it; an untouched or empty field stays quiet until submit.
  function onBlur(field: TextField) {
    setTouched((t) => ({ ...t, [field]: true }));
    if (values[field].trim() === "") return;
    const local = validateGiveawayEntry(values);
    const message = local.ok ? undefined : local.fieldErrors[field];
    if (message) setErrors((prev) => ({ ...prev, [field]: message }));
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;

    const local = validateGiveawayEntry(values);
    if (!local.ok) {
      setErrors(local.fieldErrors);
      setTouched({ fullName: true, email: true, instagramHandle: true });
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
        postcode: values.postcode,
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
  const addressErrorId = `${uid}-address-error`;
  const addressError = errors.postcode ?? errors.address;
  const submitting = status === "submitting";

  const renderText = (field: TextField) => {
    const meta = FIELD_META[field];
    const id = `${uid}-${field}`;
    const errorId = `${id}-error`;
    const error = errors[field];
    const showValid = !error && touched[field] && complete[field];
    const describedBy =
      [error ? errorId : null, field === "instagramHandle" ? noteId : null].filter(Boolean).join(" ") ||
      undefined;
    const state = error ? "error" : showValid ? "valid" : "idle";
    return (
      <div key={field} className="gw-fieldwrap">
        <label htmlFor={id} className={`gw-field gw-field--${state}`}>
          <span className="gw-field__icon" aria-hidden="true">
            <meta.Icon size={18} />
          </span>
          <span className="gw-field__body">
            <span className="gw-field__label">{meta.label}</span>
            <span className="gw-field__control">
              {field === "instagramHandle" ? (
                <span className="gw-field__prefix" aria-hidden="true">@</span>
              ) : null}
              <input
                id={id}
                name={field}
                type={meta.type}
                inputMode={meta.inputMode}
                enterKeyHint={meta.enterKeyHint}
                autoComplete={meta.autoComplete}
                autoCapitalize={field === "fullName" ? "words" : "none"}
                spellCheck={field === "fullName" ? undefined : false}
                placeholder={meta.placeholder}
                maxLength={meta.maxLength}
                value={values[field]}
                onChange={(e) => {
                  // The "@" is drawn as a prefix, so a typed or pasted one is
                  // dropped from the value rather than shown twice.
                  const next = field === "instagramHandle" ? e.target.value.replace(/^@+/, "") : e.target.value;
                  setValues((v) => ({ ...v, [field]: next }));
                  // Editing a field clears its error; blur or submit re-checks it.
                  clearError(field);
                }}
                onBlur={() => onBlur(field)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && meta.enterKeyHint === "next") {
                    e.preventDefault();
                    focusAfter(field);
                  }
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
            </span>
          </span>
          <span className="gw-field__state" aria-hidden="true">
            {showValid ? <CheckIcon size={18} /> : null}
          </span>
        </label>
        {error ? (
          <p id={errorId} className="play-field__error gw-field__error">
            {error}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <section className="gw-card" id="waitlist-form" tabIndex={-1} aria-labelledby={headingId}>
      {status === "success" ? (
        <div className="gw-done" role="status" aria-live="polite">
          <span className="gw-done__ring" aria-hidden="true">
            <CheckIcon size={30} className="gw-done__tick" />
          </span>
          <p className="gw-eyebrow">Entry received</p>
          <h2 id={headingId} className="gw-card__title">You&apos;re on the list.</h2>
          <p className="gw-card__copy">Two quick things complete your entry:</p>
          <ol className="gw-done__steps">
            <li className="gw-done__step">
              <span className="gw-done__n" aria-hidden="true">1</span>
              <div className="gw-done__text">
                <strong>Follow <InstagramHandleLink /></strong>
                <a
                  href={INSTAGRAM_ACCOUNT.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="play-btn play-btn-primary gw-done__btn"
                >
                  <InstagramIcon size={16} />
                  Open Instagram
                  <span className="gw-sr"> (opens in a new tab)</span>
                </a>
              </div>
            </li>
            <li className="gw-done__step">
              <span className="gw-done__n" aria-hidden="true">2</span>
              <div className="gw-done__text">
                <span><strong>Tag 2 people</strong> in the giveaway-post comments.</span>
              </div>
            </li>
          </ol>
          <p className="gw-done__fine">
            We&apos;ll use your Instagram handle to check the follow before the draw, so verification
            stays pending until then.
          </p>
        </div>
      ) : (
        <>
          <p className="gw-eyebrow">Join the Accqui waitlist</p>
          <h2 id={headingId} className="gw-card__title">Get early access</h2>
          <p className="gw-card__copy">
            Enter your details and Instagram handle. To qualify, follow <InstagramHandleLink /> and
            tag 2 people in the giveaway-post comments.
          </p>

          {/* Completion meter: one segment per step, filled once the shared
              validator would accept that step. Decorative; the text beside it
              carries the state and is deliberately not a live region, so typing
              never triggers an announcement. */}
          <div className={`gw-meter${doneCount === STEPS.length ? " gw-meter--ready" : ""}`}>
            <div className="gw-meter__track" aria-hidden="true">
              {STEPS.map((s) => (
                <span key={s.key} className={`gw-meter__seg${complete[s.key] ? " gw-meter__seg--on" : ""}`} />
              ))}
            </div>
            <span className="gw-meter__text">{meterText(doneCount)}</span>
          </div>

          <form onSubmit={onSubmit} noValidate className="gw-form" aria-busy={submitting}>
            <div className="gw-fields">
              {renderText("fullName")}
              {renderText("email")}

              {/* Postcode -> pick your address. The lookup owns its own labelled
                  postcode input, "Find address" button, result list and manual
                  fallback; the group carries the error for both fields. */}
              <div
                ref={lookupRef}
                className={`gw-addr${addressError ? " gw-addr--error" : ""}${complete.address ? " gw-addr--done" : ""}`}
                role="group"
                aria-label="Your address"
                aria-describedby={addressError ? addressErrorId : undefined}
              >
                <AddressLookup onSelect={onAddressSelect} />
                {values.address ? (
                  <p className="gw-picked" role="status">
                    <CheckIcon size={16} className="gw-picked__icon" />
                    <span>
                      {values.address}
                      {values.postcode && !values.address.toUpperCase().includes(values.postcode)
                        ? `, ${values.postcode}`
                        : ""}
                    </span>
                  </p>
                ) : null}
                {addressError ? (
                  <p id={addressErrorId} className="play-field__error gw-field__error">
                    {addressError}
                  </p>
                ) : null}
              </div>

              {renderText("instagramHandle")}
            </div>

            <p id={noteId} className="gw-note">
              <GiftIcon size={18} className="gw-note__icon" />
              <span>Instagram handle used to verify your follow</span>
            </p>

            <button
              type="submit"
              className={`play-btn play-btn-primary gw-submit${submitting ? " gw-submit--busy" : ""}`}
              disabled={submitting}
              aria-disabled={submitting}
            >
              {submitting ? (
                <>
                  <span className="gw-spinner" aria-hidden="true" />
                  Joining…
                </>
              ) : (
                <>
                  Join waitlist &amp; enter draw
                  <span className="play-btn__arrow gw-submit__arrow" aria-hidden="true">→</span>
                </>
              )}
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
        </>
      )}
    </section>
  );
}
