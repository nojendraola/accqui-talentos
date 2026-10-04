"use client";

import { useId, useReducer, useTransition, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { Eye, Mail, ShieldCheck } from "lucide-react";
import { previewRewardsCampaign, enqueueRewardsCampaign } from "./actions";
import { campaignEditorReducer, EMPTY_CAMPAIGN_INPUT, type CampaignAdminInput, type CampaignAdminState } from "./campaign-contract";
import { observeCampaignPreview } from "./preview-frame";

export function CampaignWorkspace({ previewEnabled, enqueueEnabled }: { previewEnabled: boolean; enqueueEnabled: boolean }) {
  const [editor, update] = useReducer(campaignEditorReducer, { input: { ...EMPTY_CAMPAIGN_INPUT }, revision: 0 });
  const [pending, startTransition] = useTransition();
  const id = useId();
  const preview = editor.result?.status === "preview" ? editor.result : undefined;
  const settled = editor.result?.status === "queued" || editor.result?.status === "uncertain";
  function submit(event: FormEvent<HTMLFormElement>, enqueue: boolean) {
    event.preventDefault();
    if (pending || settled || (!enqueue && !previewEnabled) || (enqueue && (!enqueueEnabled || !preview?.reviewed))) return;
    const form = new FormData(event.currentTarget);
    const revision = editor.revision;
    update({ type: "begin" });
    startTransition(async () => {
      let result: CampaignAdminState;
      try { result = enqueue ? await enqueueRewardsCampaign(preview, form) : await previewRewardsCampaign(form); }
      catch { result = { status: enqueue ? "uncertain" : "error", message: enqueue
        ? "The queue outcome could not be confirmed. Check Messaging before trying again."
        : "The preview could not be prepared. Nothing was queued." }; }
      update({ type: "result", revision, result });
    });
  }
  function field(name: keyof CampaignAdminInput) {
    return { name, id: `${id}-${name}`, value: editor.input[name], disabled: pending || settled,
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update({ type: "edit", field: name, value: event.target.value }) };
  }
  return <div className="rc-grid">
    <section className="rw-panel rc-compose" aria-labelledby={`${id}-draft`}>
      <p className="rw-kicker">Step 1 · Draft</p><h2 id={`${id}-draft`}>Make the message yours</h2><p className="rw-muted">Draft text stays in this tab. Previewing does not queue a message.</p>
      {!previewEnabled ? <p className="rc-notice" role="status"><ShieldCheck size={18} aria-hidden />Preview and queueing are switched off pending reviewed configuration. You can prepare draft text here.</p> : null}
      <form onSubmit={event => submit(event, false)} className="rc-form">
        <fieldset disabled={pending || settled}><legend>Exact member references</legend><p className="rw-muted">Use the existing member UUID and opaque identity UID from a trusted admin record. The server resolves the verified contact; do not enter an email address.</p>
          <label htmlFor={`${id}-memberId`}>Member UUID<input {...field("memberId")} required maxLength={36} autoComplete="off" spellCheck={false} pattern="[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}" /></label>
          <label htmlFor={`${id}-uid`}>Identity UID<input {...field("uid")} required maxLength={128} autoComplete="off" spellCheck={false} /></label>
        </fieldset>
        <label htmlFor={`${id}-subject`}>Email subject<input {...field("subject")} required maxLength={160} /></label>
        <label htmlFor={`${id}-heading`}>Message heading<input {...field("heading")} required maxLength={160} /></label>
        <label htmlFor={`${id}-message`}>Message<textarea {...field("message")} required maxLength={2000} rows={6} /><small className="rw-muted">Up to 2,000 characters in one plain-text paragraph; the email layout escapes it.</small></label>
        <button type="submit" className="rw-button" disabled={pending || settled || !previewEnabled}><Eye size={16} aria-hidden />{pending ? "Checking current state…" : "Preview current draft"}</button>
      </form>
    </section>
    <section className="rw-panel rc-review" aria-labelledby={`${id}-review`}>
      <p className="rw-kicker">Step 2 · Preview & review</p><h2 id={`${id}-review`}>See exactly what you’re preparing</h2>
      {!editor.result ? <p className="rw-muted rc-placeholder" role="status">Complete the draft and request a current preview. Any edit clears the previous preview and confirmation.</p> : null}
      {editor.result ? <p role={editor.result.status === "error" || editor.result.status === "uncertain" ? "alert" : "status"} className="rc-notice">{editor.result.message}</p> : null}
      {preview && !pending ? <>
        <p className="rc-subject"><span className="rw-muted">Subject</span><strong>{preview.rendered.subject}</strong></p>
        <iframe ref={observeCampaignPreview} title="Rewards email HTML preview" srcDoc={preview.rendered.html} sandbox="allow-same-origin" referrerPolicy="no-referrer" inert tabIndex={-1} className="rc-email-preview" />
        <p className="rw-muted">Preview links are inactive. The signed unsubscribe link is included in both email versions.</p>
        <details className="rc-details"><summary>Plain-text email</summary><pre>{preview.rendered.text}</pre></details>
        <details className="rc-details"><summary>Native unsubscribe headers</summary><dl>
          <dt>List-Unsubscribe</dt><dd><code>{preview.headers["List-Unsubscribe"]}</code></dd>
          <dt>List-Unsubscribe-Post</dt><dd><code>{preview.headers["List-Unsubscribe-Post"]}</code></dd>
        </dl></details>
        <details className="rc-details"><summary>Content review reference</summary><p className="rw-muted">This reference binds the subject, layout, sender and unsubscribe headers. Approval is controlled on the server.</p><code>{preview.templateDigest}</code></details>
        <p className="rc-notice" role="status">{preview.reviewed ? "This draft matches the server’s reviewed content." : "This draft needs content review. Queueing is unavailable."}</p>
        <div className="rc-enqueue"><p className="rw-kicker">Step 3 · Explicit queueing</p><h3>Queue one recipient</h3><p className="rw-muted">The server checks your session, current contact, consent and sending gates again. A queued message is not confirmation of sending or delivery.</p>
          {!enqueueEnabled ? <p className="rw-muted" role="status">Explicit queueing is switched off.</p> : null}
          <form key={editor.revision} onSubmit={event => submit(event, true)} className="rc-form">
            {Object.entries(editor.input).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            <label className="rc-confirm"><input type="checkbox" name="confirmQueue" required disabled={!enqueueEnabled || !preview.reviewed || pending} />I have reviewed this preview and want to queue one promotional email for this exact member.</label>
            <button type="submit" className="rw-button" disabled={!enqueueEnabled || !preview.reviewed || pending}><Mail size={16} aria-hidden />Queue one message</button>
          </form>
        </div>
      </> : null}
      {settled ? <div className="rc-followup"><Link href="/admin/rewards/messages" className="rw-button rw-button-secondary">Check Messaging</Link>
        {editor.result?.status === "queued" ? <p className="rw-muted rc-break">Queue batch: {editor.result.batchId}</p> : null}
        <button type="button" className="rw-button rw-button-secondary" onClick={() => update({ type: "reset" })} disabled={pending}>Prepare another draft</button></div> : null}
    </section>
  </div>;
}
