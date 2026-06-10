"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAnswers, saveAnswers } from "@/app/join/apply/draft-actions";
import type { AnswerMap, SaveStatus } from "@/components/join/types";

// Loads + autosaves Steps 2–6 answers for a draft applicant.
// All DB access goes through server actions (service-role, server-side);
// the browser never writes to candidate_answers directly. Saves are
// debounced 600ms and batched. Failed batches are merged back into the
// pending queue (newer typing wins per key) and retried with backoff;
// fresh user input resets the backoff clock.
//
// Flushes are SERIALIZED: a flush only starts after the previous one has
// settled. Without this, an in-flight batch carrying an older value can
// land after (or fail after) a newer concurrent batch and resurrect stale
// text. flush()/flushNow() return "queue drained" — submit must refuse to
// proceed on false, because once the application stops being a draft the
// queued rows become unwritable (saveAnswers rejects non-drafts).

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000];

export function useApplicationAnswers(applicantId: string | null) {
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [saving, setSaving] = useState<SaveStatus>("idle");

  // question_key -> step, so we persist the step column.
  const stepOf = useRef<Record<string, number>>({});
  const pending = useRef<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCount = useRef(0);
  // Serialization chain — every flush awaits the previous one.
  const inFlight = useRef<Promise<boolean>>(Promise.resolve(true));
  // Self-reference for the retry/online callbacks — assigned below.
  const flushRef = useRef<() => Promise<boolean>>(async () => true);

  // Load existing answers when the applicant id appears. setState lives in
  // the async callback, not the synchronous effect body.
  useEffect(() => {
    if (!applicantId) return;
    let cancelled = false;
    (async () => {
      const loaded = await getAnswers(applicantId);
      if (cancelled) return;
      if (Object.keys(loaded).length > 0) setAnswers(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [applicantId]);

  // The actual save attempt. Returns "queue drained": true only when the
  // batch saved AND nothing new arrived during the await.
  const doFlush = useCallback(async (): Promise<boolean> => {
    // No draft row yet — rows must stay queued, and the queue is not drained.
    if (!applicantId) return Object.keys(pending.current).length === 0;
    const toSave = pending.current;
    pending.current = {};
    const keys = Object.keys(toSave);
    if (keys.length === 0) return true;

    setSaving("saving");
    const rows = keys.map((key) => ({
      question_key: key,
      answer: toSave[key],
      step: stepOf.current[key] ?? 0,
    }));
    let ok = false;
    try {
      ok = (await saveAnswers(applicantId, rows)).ok;
    } catch {
      // Server action unreachable (offline / deploy) — same recovery path
      // as a server-side failure.
    }
    if (ok) {
      retryCount.current = 0;
      setSaving("saved");
      setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1500);
      // Keystrokes that arrived during the await are still queued.
      return Object.keys(pending.current).length === 0;
    }
    // Re-queue the failed rows — anything typed during the await wins per key.
    pending.current = { ...toSave, ...pending.current };
    setSaving("error");
    if (retryCount.current < RETRY_DELAYS_MS.length) {
      const delay = RETRY_DELAYS_MS[retryCount.current];
      retryCount.current += 1;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(() => {
        void flushRef.current();
      }, delay);
    }
    // Retries exhausted: rows stay queued; the next user input, reconnect,
    // or flushNow (submit) re-attempts the save.
    return false;
  }, [applicantId]);

  // Serialized entry point — a flush starts only after the previous one
  // settles, so an older batch can never land or requeue over a newer one.
  const flush = useCallback((): Promise<boolean> => {
    const run = inFlight.current.then(doFlush, doFlush);
    inFlight.current = run;
    return run;
  }, [doFlush]);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  // Reconnect recovery: a dead queue (retries exhausted offline) self-heals
  // the moment the browser reports connectivity.
  useEffect(() => {
    const onOnline = () => {
      retryCount.current = 0;
      void flushRef.current();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  const setAnswer = useCallback(
    (key: string, value: string, step = 0) => {
      stepOf.current[key] = step || stepOf.current[key] || 0;
      setAnswers((a) => ({ ...a, [key]: value }));
      pending.current[key] = value;
      // Fresh input resets the retry clock — the debounce below becomes the
      // only scheduled flush.
      retryCount.current = 0;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, 600);
    },
    [flush],
  );

  // Submit-time drain. One immediate second attempt absorbs a transient
  // blip; the boolean is the submit gate — never proceed on false.
  const flushNow = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
    let drained = await flush();
    if (!drained) drained = await flush();
    return drained;
  }, [flush]);

  return { answers, setAnswer, saving, flushNow };
}
