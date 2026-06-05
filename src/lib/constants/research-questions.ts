// Research questions surfaced during the application.
// Mapped to the research_category enum in Supabase.

import type { Database } from "../supabase/types";

export type ResearchCategory = Database["public"]["Enums"]["research_category"];

export type QuestionType =
  | "text"          // single line
  | "textarea"      // multi-line
  | "yes-no"
  | "multi-select"
  | "single-select";

export interface Choice {
  id: string;
  label: string;
}

export interface Question {
  key: string;                 // stored in candidate_answers.question_key
  prompt: string;
  helper?: string;
  type: QuestionType;
  category?: ResearchCategory; // for research_responses rows
  choices?: Choice[];
  optional?: boolean;
}

export interface QuestionSection {
  id: string;
  title: string;
  description?: string;
  questions: Question[];
}

// ---------------------------------------------------------------------
// Step 4 — Renting Experience
// ---------------------------------------------------------------------
export const RENTING_EXPERIENCE: QuestionSection = {
  id: "renting-experience",
  title: "Your renting experience",
  description:
    "We're listening to thousands of renters across the UK. Your honest answers shape what we build.",
  questions: [
    {
      key: "ever_rented",
      prompt: "Have you rented accommodation before?",
      type: "yes-no",
    },
    {
      key: "most_frustrating_part",
      prompt: "What was the most frustrating part of renting?",
      type: "textarea",
    },
    {
      key: "issues_experienced",
      prompt: "Have you experienced any of these?",
      type: "multi-select",
      choices: [
        { id: "deposit_disputes", label: "Deposit disputes" },
        { id: "maintenance_issues", label: "Maintenance issues" },
        { id: "scam_listings", label: "Scam listings" },
        { id: "hidden_fees", label: "Hidden fees" },
        { id: "guarantor_problems", label: "Guarantor problems" },
        { id: "utility_setup_problems", label: "Utility setup problems" },
        { id: "poor_communication", label: "Poor communication" },
      ],
    },
    {
      key: "issue_story",
      prompt: "Please describe what happened.",
      helper:
        "Even a few sentences help. We anonymise everything we publish.",
      type: "textarea",
      optional: true,
    },
    {
      key: "wished_existed",
      prompt: "What do you wish existed that would have made renting easier?",
      type: "textarea",
    },
    {
      key: "ai_assistant_wish",
      prompt:
        "If you had an AI assistant helping you rent, what would you want it to do?",
      type: "textarea",
    },
  ],
};

// ---------------------------------------------------------------------
// Step 5a — Viewing Experience
// ---------------------------------------------------------------------
export const VIEWING_EXPERIENCE: QuestionSection = {
  id: "viewing-experience",
  title: "Before you viewed a property",
  questions: [
    {
      key: "viewing_info_wanted",
      prompt: "What information did you wish you had before viewing?",
      type: "textarea",
    },
    {
      key: "property_matched_listing",
      prompt: "Did the property match the listing?",
      type: "yes-no",
    },
    {
      key: "issues_after_moving",
      prompt: "Did you discover issues after moving in?",
      type: "textarea",
      optional: true,
    },
  ],
};

// ---------------------------------------------------------------------
// Step 5b — Move-In Evidence
// ---------------------------------------------------------------------
export const MOVE_IN_EVIDENCE: QuestionSection = {
  id: "move-in-evidence",
  title: "On the day you moved in",
  description:
    "This is where Accqui's first product lives. Your honest answers here are gold.",
  questions: [
    {
      key: "took_photos_videos",
      prompt: "Did you take photos or videos?",
      type: "yes-no",
    },
    {
      key: "capture_tool",
      prompt: "What did you use?",
      type: "single-select",
      choices: [
        { id: "phone_camera", label: "Phone camera" },
        { id: "whatsapp", label: "WhatsApp" },
        { id: "snapchat", label: "Snapchat" },
        { id: "inventory_report", label: "Inventory report" },
        { id: "other", label: "Other" },
      ],
      optional: true,
    },
    {
      key: "storage_location",
      prompt: "Where were they stored?",
      type: "text",
      optional: true,
    },
    {
      key: "needed_later",
      prompt: "Did you need them later?",
      type: "yes-no",
      optional: true,
    },
    {
      key: "easy_to_find",
      prompt: "Could you find them easily?",
      type: "yes-no",
      optional: true,
    },
  ],
};

// ---------------------------------------------------------------------
// Step 5c — Deposit Protection
// ---------------------------------------------------------------------
export const DEPOSIT_PROTECTION: QuestionSection = {
  id: "deposit-protection",
  title: "On the day you moved out",
  questions: [
    {
      key: "unfair_deduction",
      prompt: "Have you experienced an unfair deposit deduction?",
      type: "yes-no",
    },
    {
      key: "deduction_reason",
      prompt: "What was the reason given?",
      type: "textarea",
      optional: true,
    },
    {
      key: "had_evidence",
      prompt: "Did you have evidence?",
      type: "yes-no",
      optional: true,
    },
    {
      key: "challenge_successful",
      prompt: "Were you successful in challenging it?",
      type: "yes-no",
      optional: true,
    },
  ],
};

// ---------------------------------------------------------------------
// Step 6 — Product Discovery
// ---------------------------------------------------------------------
export const PRODUCT_DISCOVERY: QuestionSection = {
  id: "product-discovery",
  title: "If we could solve one thing for you",
  questions: [
    {
      key: "one_problem_to_solve",
      prompt:
        "If Accqui could solve one renting problem for you, what would it be?",
      type: "textarea",
    },
  ],
};

export const RESEARCH_SECTIONS = [
  RENTING_EXPERIENCE,
  VIEWING_EXPERIENCE,
  MOVE_IN_EVIDENCE,
  DEPOSIT_PROTECTION,
  PRODUCT_DISCOVERY,
];
