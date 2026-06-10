import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Apply",
  description:
    "One question at a time, about 10 minutes. Auto-saved, so you can leave and come back.",
};

export default function ApplyLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <div className="min-h-full">{children}</div>;
}
