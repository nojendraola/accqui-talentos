// Single source of truth for the Accqui logo.
//
// Customer-facing lockups always render /accqui-logo.svg — the supplied
// horizontal vector. Paper tone is produced with a lossless white CSS filter
// so dark and light surfaces still share one source of truth.
//
// Use <Logo variant="square" /> for the full app icon, <Logo variant="mark" />
// for the standalone A glyph that picks up the parent's `color`, or
// <Logo variant="lockup" /> is retained as a backwards-compatible alias for
// that exact horizontal vector; it no longer builds a substitute from text.

import Link from "next/link";

type Variant = "square" | "mark" | "lockup" | "wordmark";
type Tone = "ink" | "paper";
type Size = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_PX: Record<Size, number> = {
  xs: 18,
  sm: 22,
  md: 28,
  lg: 40,
  xl: 64,
};

const WORDMARK_NATURAL = { width: 490, height: 154 } as const;

interface LogoProps {
  variant?: Variant;
  size?: Size;
  /** Wrap the lockup in a <Link href="/" />. Defaults to true on lockup. */
  asLink?: boolean;
  /** Override the link destination. Defaults to /. */
  href?: string;
  /** Override the accessible label. */
  ariaLabel?: string;
  /** Override the wordmark text (only used by "lockup"). */
  wordmark?: string;
  /** Hide the "." accent (only used by "lockup"). Default false. */
  hideDot?: boolean;
  /** Hide the square icon, rendering the wordmark alone (only used by
   *  "lockup"). The nav uses this to show just "Accqui". */
  hideMark?: boolean;
  /** Colour of the horizontal lockup (only used by "wordmark"): ink on
   *  light grounds, paper on dark ones. Default "ink". */
  tone?: Tone;
  /** Inline style override for the wrapper. */
  style?: React.CSSProperties;
  /** Additional className passed to the outer element. */
  className?: string;
}

/**
 * Single Accqui logo component — square mark / standalone A / icon+wordmark
 * lockup. Avoids next/image so it's safe to render inside emails (rendered
 * by ReactDOMServer) and in OG-image layouts.
 */
export function Logo({
  variant = "lockup",
  size = "md",
  asLink,
  href = "/",
  ariaLabel,
  tone = "ink",
  style,
  className,
}: LogoProps) {
  const px = SIZE_PX[size];
  const label = ariaLabel ?? "Accqui, home";

  if (variant === "wordmark" || variant === "lockup") {
    // Horizontal brand lockup as a flat image. `size` sets the rendered
    // height; the width keeps the asset's natural aspect ratio.
    const height = Math.round(px * 1.1);
    const width = Math.round((height * WORDMARK_NATURAL.width) / WORDMARK_NATURAL.height);
    const img = (
      <img
        src="/accqui-logo.svg"
        alt={asLink ?? true ? "" : label}
        width={width}
        height={height}
        decoding="async"
        style={{
          display: "block",
          width,
          height,
          filter: tone === "paper" ? "brightness(0) invert(1)" : undefined,
        }}
      />
    );
    const wrapperStyle: React.CSSProperties = {
      display: "inline-flex",
      alignItems: "center",
      lineHeight: 0,
      ...style,
    };
    if (asLink ?? true) {
      return (
        <Link href={href} aria-label={label} className={className} style={wrapperStyle}>
          {img}
        </Link>
      );
    }
    return (
      <span className={className} style={wrapperStyle}>
        {img}
      </span>
    );
  }

  if (variant === "square") {
    return (
      <img
        src="/icon.svg"
        alt={label}
        width={px}
        height={px}
        style={{ display: "inline-block", borderRadius: Math.round(px * 0.22), ...style }}
        className={className}
      />
    );
  }

  if (variant === "mark") {
    // The A glyph, no background — colour inherits from currentColor.
    return (
      <span
        role="img"
        aria-label={label}
        style={{
          display: "inline-block",
          width: px,
          height: px,
          color: "currentColor",
          ...style,
        }}
        className={className}
      >
        <svg
          viewBox="0 0 1024 1024"
          width={px}
          height={px}
          fill="currentColor"
          fillRule="evenodd"
          aria-hidden
        >
          <path d="M 512 232 L 254 800 L 376 800 L 432 668 L 592 668 L 648 800 L 770 800 Z M 458 560 L 566 560 L 512 412 Z" />
          <rect x="432" y="588" width="160" height="56" />
        </svg>
      </span>
    );
  }

  return null;
}
