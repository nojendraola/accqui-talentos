"use client";

/** Reload also rechecks the failed layout authority; a same-route Link does not. */
export function ReadRetry() {
  return <button className="ev-cta" type="button" onClick={() => window.location.reload()}>Try again</button>;
}
