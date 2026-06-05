import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Apply",
  description: "Six steps. Auto-saved. Resume anytime.",
};

export default function ApplyLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <div className="min-h-full">{children}</div>;
}
