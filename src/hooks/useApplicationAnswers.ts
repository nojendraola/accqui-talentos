"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAnswers, saveAnswers } from "@/app/join/apply/draft-actions";
import type { AnswerMap, SaveStatus } from "@/components/join/types";

// Loads + autosaves Steps 2–6 answers for a draft applicant.
// All DB access goes through server actions (service-role, server-side);
// the browser never writes to candidate_answers directly. Saves are
// debounced 600ms and batched.

export function useApplicationAnswers(applicantId: string | null) {
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [saving, setSaving] = useState<SaveStatus>("idle");

  // question_key -> step, so we persist the step column.
  const stepOf = useRef<Record<string, number>>({});
  const pending = useRef<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    const res = await saveAnswers(applicantId, rows);
    if (res.ok) {
      setSaving("saved");
      setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1500);
    } else {
      setSaving("error");
    }
  }, [applicantId]);

  const setAnswer = useCallback(
    (key: string, value: string, step = 0) => {
      stepOf.current[key] = step || stepOf.current[key] || 0;
      setAnswers((a) => ({ ...a, [key]: value }));
      pending.current[key] = value;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, 600);
    },
    [flush],
  );

  const flushNow = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    await flush();
  }, [flush]);

  return { answers, setAnswer, saving, flushNow };
}
