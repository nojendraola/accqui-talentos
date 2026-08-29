import { permanentRedirect } from "next/navigation";

// The careers hub now lives at /careers — one page, richer, SEO-first. This
// route used to be a second "Open roles" hub, which duplicated it; it is now a
// PERMANENT (308) redirect so search engines consolidate the old /join URL and
// its link equity into /careers, rather than keeping both indexed (a 307 would).
//
// NOTE: only the bare /join hub redirects. The application wizard and its whole
// subtree (/join/apply, /join/apply/resume, /join/apply/submitted, …) are
// untouched — they sit under /join/* and are matched by their own routes.
export default function JoinPage() {
  permanentRedirect("/careers");
}
