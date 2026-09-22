"use client";

// Events journey error boundary.
//
// Deliberately says nothing about WHY. An error page is rendered to whoever
// asked for the URL, so it must not leak a provider message, a stack, an
// internal hostname or a database error. The digest is the only identifier
// shown: it is what a support conversation quotes, and it maps to a server log
// entry that nobody but Accqui can read.
//
// The retry path matters more than the copy. Once this journey talks to Cloud
// Run, the common failure is transient, and `reset()` re-renders the segment
// without discarding the rest of the app.

import { AlertTriangle } from "lucide-react";

export default function EventsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="ev-state ev-state--error" role="alert">
      <AlertTriangle size={30} aria-hidden />
      <h2>We could not load this page</h2>
      <p>
        Something went wrong on our side. Your Accqui Points have not been spent and
        nothing has been charged. Trying again usually works.
      </p>
      <button className="ev-cta" onClick={reset} type="button">
        Try again
      </button>
      {error.digest ? (
        <p className="ev-note" style={{ marginTop: 14 }}>
          Reference: <code>{error.digest}</code>
        </p>
      ) : null}
    </div>
  );
}
