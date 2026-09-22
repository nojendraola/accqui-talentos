// Create an event.
//
// It is always created as a DRAFT — the service decides that, not this form.
// Publishing is a separate, explicit act on the event's own page, so nothing
// here can put an event in front of customers by accident. Artwork is attached
// after creation, because the object name is derived from the event id.

import type { Metadata } from "next";
import Link from "next/link";
import { AdminForm } from "@/components/events/staff/AdminForm";
import { EventFields, PricingFields } from "@/components/events/staff/EventFields";
import { createEventAction } from "../actions";

export const metadata: Metadata = { title: "New event" };

export default function NewEventPage() {
  return (
    <main className="ev-admin__main">
      <p className="ev-back">
        <Link href="/staff/event-administration">← Events</Link>
      </p>

      <div className="ev-head">
        <span>Accqui event administration</span>
        <h1>Create an event</h1>
        <p>
          It is saved as a draft. Nobody can find it until you publish it, and you
          can add the artwork on the next screen.
        </p>
      </div>

      <div className="ev-panel">
        <AdminForm action={createEventAction} submitLabel="Create draft"
          pendingLabel="Creating…" testId="create-event">
          <EventFields />
          <PricingFields includeAllocation />
        </AdminForm>
      </div>
    </main>
  );
}
