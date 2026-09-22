// Development only. The probe is a diagnostic, not a page of the product, and a
// route that reports internals has no business existing in a production build.
import { notFound } from "next/navigation";

export default function ProbeLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === "production") notFound();
  return <>{children}</>;
}
