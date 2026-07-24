import { redirect } from "next/navigation";

// /careers is a friendly alias people type or share. The Careers hub itself
// lives at /join, so send everyone there. Server-side redirect, no render.
export default function CareersPage() {
  redirect("/join");
}
