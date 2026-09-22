// A two-second answer to "is the browser actually running this app?"
//
// WHY THIS EXISTS. A Next app whose client JavaScript never starts does not
// look broken. Every page renders — the server produced the HTML — and the only
// symptom is that nothing responds: buttons do nothing, client-only components
// never appear, and links do full page loads. It is easy to spend an afternoon
// blaming the feature you were working on.
//
// This page fails visibly instead. Open it and press the button:
//
//   MOUNTED + a number that goes up  -> the browser is running the app
//   not-mounted + a number that does not move -> it is NOT
//
// THE CAUSE WE HIT, so the next person does not have to find it again: Next 16
// blocks cross-origin access to dev resources, and "cross-origin" includes
// reaching the dev server at http://127.0.0.1:PORT when it considers itself
// http://localhost:PORT. `allowedDevOrigins` in `next.config.ts` lists both, so
// either spelling works. If this page says not-mounted, check the dev server's
// own output for a line beginning "Blocked cross-origin request" before
// suspecting anything else — and note that a failing HMR WebSocket in the
// console is a CONSEQUENCE of that block, not the cause of anything.
//
// Development only. In production it does not exist.

"use client";

import { useEffect, useState } from "react";

export default function HydrationProbe() {
  const [count, setCount] = useState(0);
  const [mounted, setMounted] = useState(false);
  // Deferred by a timeout rather than set synchronously in the effect. The
  // lint rule against synchronous setState in an effect is about cascading
  // renders, and it is right; a deferred update is a normal second render and
  // still proves the only thing this probe is asking, which is that effects run
  // at all.
  useEffect(() => {
    const id = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(id);
  }, []);

  return (
    <main style={{ fontFamily: "ui-monospace, monospace", padding: 32, lineHeight: 1.7 }}>
      <h1 style={{ fontSize: 20 }}>Hydration probe</h1>
      <p>
        Client JavaScript:{" "}
        <b id="mounted" style={{ color: mounted ? "#0a7" : "#c00" }}>
          {mounted ? "MOUNTED" : "not-mounted"}
        </b>
      </p>
      <p>Clicks: <b id="count">{count}</b></p>
      <button id="inc" type="button" onClick={() => setCount((n) => n + 1)}
        style={{ padding: "8px 14px", fontSize: 15 }}>
        increment
      </button>
      <p style={{ marginTop: 24, maxWidth: 560, color: "#555" }}>
        If this says <b>not-mounted</b> and the number never moves, no page in
        this application is interactive, whatever else you are looking at. Read
        the comment at the top of this file.
      </p>
    </main>
  );
}
