// File-size + MIME-type limits for uploads, mirrored from the
// Supabase Storage bucket config so the client can validate before
// sending bytes over the wire.

export const UPLOAD_LIMITS = {
  candidate: {
    bucket: "candidate-files",
    maxBytes: 25 * 1024 * 1024,      // 25 MB
    // PDF, Word (.doc/.docx) and images. The two Word MIME types must ALSO be
    // in the bucket's allowed_mime_types (see 0019_candidate_files_mime.sql)
    // or storage rejects the PUT with a 400 even though the client allowed it.
    accept: [
      "application/pdf",
      "application/msword", // .doc
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/heic",
    ],
    label: "PDF, Word doc, or image · up to 25 MB",
  },
  audio: {
    bucket: "audio-submissions",
    maxBytes: 50 * 1024 * 1024,      // 50 MB
    accept: ["audio/webm", "audio/mpeg", "audio/wav", "audio/mp4", "audio/ogg"],
    label: "MP3, WAV, OGG, M4A · up to 50 MB · 3 to 5 min",
    maxDurationSec: 5 * 60,
  },
  video: {
    bucket: "video-submissions",
    maxBytes: 200 * 1024 * 1024,     // 200 MB
    accept: ["video/webm", "video/mp4", "video/quicktime", "video/x-matroska"],
    label: "MP4, MOV, WEBM · up to 200 MB · 1 to 3 min",
    maxDurationSec: 3 * 60,
  },
  movein: {
    bucket: "move-in-photos",
    maxBytes: 15 * 1024 * 1024,      // 15 MB — mirrors the bucket limit in 0012
    // HEIC/HEIF included deliberately: it's what iPhones produce by default.
    accept: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
    label: "JPEG, PNG, WEBP, HEIC · up to 15 MB each",
  },
  // Optional photos on the public (anonymous) renting-review flow. Mirrors the
  // review-photos bucket config in migration 0024. Uploads go through a
  // server-minted signed upload URL (createReviewPhotoUpload) — the throttle +
  // validation run before any bytes are written.
  review: {
    bucket: "review-photos",
    maxBytes: 15 * 1024 * 1024,      // 15 MB — mirrors the bucket limit in 0024
    accept: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
    label: "JPEG, PNG, WEBP, HEIC · up to 15 MB each",
    maxCount: 8,
  },
} as const;

// Extension → canonical MIME for candidate (CV/portfolio) uploads. Mobile
// in-app browsers (Instagram, LinkedIn, Gmail, the Files app) routinely hand us
// a File with an empty or generic "application/octet-stream" type — and some
// Android pickers mislabel .docx as application/zip. We recover the real type
// from the extension so the client validate check passes AND the storage
// contentType is one the bucket accepts.
export const CANDIDATE_EXT_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heic",
};

// `accept` for the <input type=file>. Extensions FIRST — mobile pickers honour
// them far more reliably than MIME types — followed by the canonical MIME list.
export const CANDIDATE_ACCEPT_ATTR = [
  ".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg", ".webp", ".heic", ".heif",
  ...UPLOAD_LIMITS.candidate.accept,
].join(",");

export const RETENTION_POLICY = {
  rejected_months: 12,
  waitlisted_months: 24,
  research_anonymise_months: 24,
  audit_logs_years: 7,
};
