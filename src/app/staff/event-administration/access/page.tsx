// Who may administer the Accqui events programme.
//
// A READ, and it could not be anything else: the serving role has SELECT on
// `ticketing.administration_grants` and nothing more (migration 013), so the
// service cannot grant or revoke even if this screen asked it to. Granting
// requires database access and goes through
// `services/events-ticketing/scripts/grant-administration.mjs`.
//
// That is a deliberate boundary rather than an unfinished screen: an API that
// could grant itself administration is an API one bug away from granting
// anybody. It is also the whole bootstrap story — somebody has to be the first
// administrator, and at that moment there is no administrator to authorise it.

import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { administrationAccess } from "@/lib/events/administration/server";

export const metadata: Metadata = { title: "Access" };
export const dynamic = "force-dynamic";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB");

export default async function AdministrationAccessPage() {
  const { actor, grants } = await administrationAccess();

  return (
    <main className="ev-admin__main">
      <div className="ev-head">
        <span>Accqui event administration</span>
        <h1>Who has access</h1>
        <p>
          Events administration is granted to a person, individually. It is not implied by
          being an Accqui member, a partner, or a TalentOS administrator.
        </p>
      </div>

      <section className="ev-panel" aria-labelledby="h-you">
        <h2 id="h-you">You</h2>
        <dl className="ev-facts">
          <div>
            <dt>Recorded as</dt>
            <dd><code data-testid="actor-ref">{actor.ref}</code></dd>
          </div>
          <div>
            <dt>Verified</dt>
            <dd data-testid="actor-source">
              {actor.source === "rewards-verified"
                ? "Through Accqui sign-in"
                : "Not verified — a shared development token"}
            </dd>
          </div>
        </dl>
        <p className="ev-note">
          This is what appears in the audit trail beside everything you change.
        </p>
      </section>

      <section className="ev-panel" aria-labelledby="h-holders">
        <h2 id="h-holders">
          <KeyRound size={16} aria-hidden /> Current grants
        </h2>
        {grants.length === 0 ? (
          <p data-testid="no-grants">
            Nobody holds an administration grant. On this preview the shared development token
            is standing in for a person.
          </p>
        ) : (
          <table className="ev-admin__table" data-testid="grants">
            <thead>
              <tr><th>Member</th><th>Role</th><th>Granted by</th><th>Granted</th></tr>
            </thead>
            <tbody>
              {grants.map((grant) => (
                <tr key={`${grant.memberRef}-${grant.role}`}
                  data-testid={`grant-${grant.memberRef}`}>
                  <td><code>{grant.memberRef}</code></td>
                  <td>{grant.role}</td>
                  <td>{grant.grantedBy}</td>
                  <td>{when(grant.grantedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="ev-note">
          Granting and revoking are not available here, and cannot be: the service can read this
          table but not write it. They are done against the database with{" "}
          <code>scripts/grant-administration.mjs</code>, which records the act in the same audit
          trail as everything else. A revoked grant takes effect on that person&rsquo;s next
          request.
        </p>
      </section>

      <section className="ev-panel" aria-labelledby="h-scanner">
        <h2 id="h-scanner">Door staff are separate</h2>
        <p className="ev-note">
          A grant here covers the events programme: creating events, pricing, allocation,
          publishing. It gives nobody a role at a door. Scanning an event is a separate,
          per-event grant, held in a different table with its own roles — and neither table will
          accept the other&rsquo;s.
        </p>
      </section>
    </main>
  );
}
