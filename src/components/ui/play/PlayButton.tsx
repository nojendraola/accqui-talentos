"use client";

// PlayButton — the Play design system's single button primitive.
// Replaces every ad-hoc `btn`, `btn-ink`, `btn-outline`, `send-btn` we found
// in the audit. Two variants and an optional rendered-as-anchor mode for
// links that need to look like buttons.

import type { ReactNode, ButtonHTMLAttributes, AnchorHTMLAttributes } from "react";
import Link from "next/link";

type Variant = "primary" | "ghost";
type Size = "default" | "small";

const classFor = (variant: Variant, size: Size, extra?: string) => {
  const base = "play-btn";
  const v = variant === "primary" ? "play-btn-primary" : "play-btn-ghost";
  const s = size === "small" ? "play-btn--sm" : "";
  return [base, v, s, extra].filter(Boolean).join(" ");
};

interface CommonProps {
  variant?: Variant;
  size?: Size;
  children: ReactNode;
  className?: string;
}

type ButtonProps = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">;

type AnchorProps = CommonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children" | "href"> & {
    href: string;
  };

export function PlayButton({
  variant = "primary",
  size = "default",
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button type={type} className={classFor(variant, size, className)} {...rest}>
      {children}
    </button>
  );
}

export function PlayLinkButton({
  variant = "primary",
  size = "default",
  className,
  href,
  children,
  ...rest
}: AnchorProps) {
  const isExternal = /^(https?:|mailto:|tel:)/i.test(href);
  if (isExternal) {
    return (
      <a href={href} className={classFor(variant, size, className)} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={classFor(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}
