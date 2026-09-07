// Inline icons for the giveaway landing (check, ticket, gift). The Figma
// exports could not be fetched from the build environment (asset host blocked),
// so these are drawn to the same outer boxes the design specifies — swap for
// the exported SVGs when the asset host is reachable. All decorative.

type IconProps = { size?: number; className?: string };

export function CheckIcon({ size = 20, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" className={className}>
      <path d="M4.5 10.5l3.4 3.3L15.5 6.5" fill="none" stroke="#0d8c59" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TicketIcon({ size = 24, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path
        d="M3.5 8.5A2 2 0 0 1 5.5 6.5h13a2 2 0 0 1 2 2v1.6a2.4 2.4 0 0 0 0 4.8v1.6a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-1.6a2.4 2.4 0 0 0 0-4.8V8.5z"
        fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"
      />
      <path d="M14.5 7v10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2.2 2.2" />
    </svg>
  );
}

export function GiftIcon({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" focusable="false" className={className}>
      <rect x="2.25" y="7" width="13.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M1.75 4.75h14.5v2.6H1.75z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M9 4.75v10.75" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9 4.75C7.6 4.75 5.6 4 5.6 2.9c0-1.4 2.2-1.1 3.4 1.85 1.2-2.95 3.4-3.25 3.4-1.85 0 1.1-2 1.85-3.4 1.85z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

// Field affordances for the entry form: a leading glyph per field so the eye
// can scan the card without reading every label. Decorative; the labels carry
// the meaning.
export function UserIcon({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" className={className}>
      <circle cx="10" cy="6.5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M3.6 17c.7-3.3 3.2-5 6.4-5s5.7 1.7 6.4 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

export function MailIcon({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" className={className}>
      <rect x="2.5" y="4.5" width="15" height="11" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M3.5 6.5l6.5 4.6 6.5-4.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PinIcon({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" className={className}>
      <path d="M10 17.5s5-4.6 5-9a5 5 0 1 0-10 0c0 4.4 5 9 5 9z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="10" cy="8.5" r="1.8" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

export function InstagramIcon({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" className={className}>
      <rect x="3" y="3" width="14" height="14" rx="4" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="10" cy="10" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="14.1" cy="5.9" r="1" fill="currentColor" />
    </svg>
  );
}
