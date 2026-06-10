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
  // Self-reference for the retry timer — assigned right after flush below.
  const flushRef = useRef<() => Promise<void>>(async () => {});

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

  const flush = useCallback(async () => {
    if (!applicantId) return;
    const toSave = pending.current;
    pending.current = {};
    const keys = Object.keys(toSave);
    if (keys.length === 0) return;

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
      return;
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
    // Retries exhausted: rows stay queued; the next user input or flushNow
    // (submit) re-attempts the save.
  }, [applicantId]);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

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

  const flushNow = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
    await flush();
  }, [flush]);

  return { answers, setAnswer, saving, flushNow };
}
