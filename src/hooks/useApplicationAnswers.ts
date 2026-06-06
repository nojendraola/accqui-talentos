"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { AnswerMap, SaveStatus } from "@/components/join/types";

// Loads + autosaves Steps 2–6 answers for a draft applicant.
// Answers live in candidate_answers, keyed by (applicant_id, question_key),
// upserted with a 600ms debounce. `step` is recorded for analytics.

export function useApplicationAnswers(applicantId: string | null) {
  const supabase = useRef(supabaseBrowser());
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [saving, setSaving] = useState<SaveStatus>("idle");

  // question_key -> step, so we can persist the step column. Populated as
  // setAnswer is called; defaults to 0 if unknown.
  const stepOf = useRef<Record<string, number>>({});
  const pending = useRef<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load existing answers once we know the applicant id. All setState calls
  // live inside the async callback (not the synchronous effect body) so we
  // only update React state in response to the external fetch completing.
  useEffect(() => {
    if (!applicantId) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.current
        .from("candidate_answers")
        .select("question_key,answer,step")
        .eq("applicant_id", applicantId);
      if (cancelled || !data) return;
      const map: AnswerMap = {};
      for (const row of data) {
        map[row.question_key] = row.answer ?? "";
        stepOf.current[row.question_key] = row.step ?? 0;
      }
      setAnswers(map);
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
    try {
      const rows = keys.map((key) => ({
        applicant_id: applicantId,
        question_key: key,
        answer: toSave[key],
        step: stepOf.current[key] ?? 0,
      }));
      const { error } = await supabase.current
        .from("candidate_answers")
        .upsert(rows, { onConflict: "applicant_id,question_key" });
      if (error) throw error;
      setSaving("saved");
      setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1500);
    } catch (err) {
      console.error("answer autosave error:", err);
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

  // Flush any pending save immediately (call before advancing a step).
  const flushNow = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    await flush();
  }, [flush]);

  return { answers, setAnswer, saving, flushNow };
}
