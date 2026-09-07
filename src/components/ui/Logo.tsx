// Single source of truth for the Accqui logo.
//
// Two physical assets in /public/:
//   - /icon.svg       — full square mark (A on navy rounded square). Self-
//                       contained; works on light AND dark backgrounds. Use
//                       this when the logo is the focal element (favicon,
//                       app icon, OG image, splash, large hero presence).
//   - /icon-mark.svg  — JUST the A shape, no background. Uses currentColor
//                       so it inherits text colour — perfect for inline
//                       wordmark-style usage (nav bars, footers, email
//                       headers) where the design system's typography
//                       palette should drive it.
//   - /logo-lockup-ink.png / /logo-lockup-paper.png
//                     — the horizontal brand lockup (A mark + "Accqui"
//                       wordmark), composed from the same pixels as
//                       /logo-wide.png. Ink for light grounds, paper for
//                       dark ones. Use <Logo variant="wordmark" tone=… />.
//
// Use <Logo variant="square" /> for the full app icon, <Logo variant="mark" />
// for the standalone A glyph that picks up the parent's `color`, or
// <Logo variant="lockup" /> for the icon + "accqui" wordmark combo we use
// across nav / auth / portal chrome.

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

// Natural pixel size of the horizontal lockup PNGs; the rendered width is
// derived from it so the image never reflows once it loads.
const WORDMARK_NATURAL = { width: 965, height: 268 } as const;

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
  wordmark = "Accqui",
  hideDot = true,
  // Chrome lockups are wordmark-only by default (the brand mark is reserved
  // for the favicon / app icon / auth badge). Pass hideMark={false} to bring
  // the square mark back for a specific lockup.
  hideMark = true,
  tone = "ink",
  style,
  className,
}: LogoProps) {
  const px = SIZE_PX[size];
  const label = ariaLabel ?? "Accqui, home";

  if (variant === "wordmark") {
    // Horizontal brand lockup as a flat image. `size` sets the rendered
    // height; the width keeps the asset's natural aspect ratio.
    const height = Math.round(px * 1.1);
    const width = Math.round((height * WORDMARK_NATURAL.width) / WORDMARK_NATURAL.height);
    const img = (
      <img
        src={tone === "paper" ? "/logo-lockup-paper.png" : "/logo-lockup-ink.png"}
        alt={asLink ?? true ? "" : label}
        width={width}
        height={height}
        decoding="async"
        style={{ display: "block", width, height }}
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

  // Lockup: square icon + wordmark + dot.
  const linkify = asLink ?? true;
  const inner = (
    <>
      {!hideMark && (
        <img
          src="/apple-touch-icon.png"
          alt=""
          width={px}
          height={px}
          style={{ display: "inline-block", borderRadius: Math.round(px * 0.22) }}
        />
      )}
      <span
        style={{
          fontWeight: 800,
          fontSize: Math.round(px * 0.72),
          letterSpacing: "-0.025em",
          lineHeight: 1,
          color: "var(--ink, currentColor)",
          textTransform: "none",
        }}
      >
        {wordmark}
        {!hideDot && (
          <span
            aria-hidden
            style={{ color: "var(--blue, #2D5BFF)" }}
          >
            .
          </span>
        )}
      </span>
    </>
  );

  const wrapperStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: Math.round(px * 0.3),
    textDecoration: "none",
    color: "var(--ink, currentColor)",
    ...style,
  };

  if (linkify) {
    return (
      <Link
        href={href}
        aria-label={label}
        className={className}
        style={wrapperStyle}
      >
        {inner}
      </Link>
    );
  }
  return (
    <span aria-label={label} role="img" className={className} style={wrapperStyle}>
      {inner}
    </span>
  );
}
