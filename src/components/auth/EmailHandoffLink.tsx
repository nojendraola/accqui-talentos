"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { stashAuthEmail } from "@/lib/auth/email-handoff";

/**
 * A link to an auth page that pre-fills `email` there without putting it in
 * the URL: the address is handed over in this tab's session storage on click.
 * See lib/auth/email-handoff.ts for why a URL is the wrong place for it.
 */
export function EmailHandoffLink({ email, onClick, ...props }: ComponentProps<typeof Link> & { email: string }) {
  return <Link {...props} onClick={(event) => { stashAuthEmail(email); onClick?.(event); }} />;
}
