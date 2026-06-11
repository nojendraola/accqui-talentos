// File-size + MIME-type limits for uploads, mirrored from the
// Supabase Storage bucket config so the client can validate before
// sending bytes over the wire.

export const UPLOAD_LIMITS = {
  candidate: {
    bucket: "candidate-files",
    maxBytes: 25 * 1024 * 1024,      // 25 MB
    accept: ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/heic"],
    label: "PDF or image · up to 25 MB",
  },
  audio: {
    bucket: "audio-submissions",
    maxBytes: 50 * 1024 * 1024,      // 50 MB
    accept: ["audio/webm", "audio/mpeg", "audio/wav", "audio/mp4", "audio/ogg"],
    label: "MP3, WAV, OGG, M4A · up to 50 MB · 3–5 min",
    maxDurationSec: 5 * 60,
  },
  video: {
    bucket: "video-submissions",
    maxBytes: 200 * 1024 * 1024,     // 200 MB
    accept: ["video/webm", "video/mp4", "video/quicktime", "video/x-matroska"],
    label: "MP4, MOV, WEBM · up to 200 MB · 1–3 min",
    maxDurationSec: 3 * 60,
  },
  movein: {
    bucket: "move-in-photos",
    maxBytes: 15 * 1024 * 1024,      // 15 MB — mirrors the bucket limit in 0012
    // HEIC/HEIF included deliberately: it's what iPhones produce by default.
    accept: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
    label: "JPEG, PNG, WEBP, HEIC · up to 15 MB each",
  },
} as const;

export const RETENTION_POLICY = {
  rejected_months: 12,
  waitlisted_months: 24,
  research_anonymise_months: 24,
  audit_logs_years: 7,
};
