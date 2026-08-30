import { redirect } from "next/navigation";

// Preserve old bookmarks while keeping `/` as the single canonical homepage.
export default function LegacyHomePage(): never {
  redirect("/");
}
