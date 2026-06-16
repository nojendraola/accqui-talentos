import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Apply",
  description:
    "One question at a time, 25 to 35 minutes done properly. Auto-saved, so you can leave and come back.",
};

export default function ApplyLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <div className="min-h-full">{children}</div>;
}
