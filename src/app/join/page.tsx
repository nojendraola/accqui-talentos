import { redirect } from "next/navigation";

// Preserve every existing /join link while /careers becomes the canonical
// public careers destination. The application itself remains at /join/apply.
export default function LegacyCareersPage() {
  redirect("/careers");
}
