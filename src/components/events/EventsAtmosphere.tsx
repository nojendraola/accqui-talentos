import type { CSSProperties } from "react";

/**
 * The same quiet, colourful depth language used by the current Accqui site.
 * Positions are fixed (not random) so server and browser output always match.
 * Motion is CSS-only, decorative, and disabled by the shared reduced-motion
 * contract.
 */
const ORBS = [
  [4, 12, 7, "blue", 0], [12, 72, 5, "lime", 2], [21, 31, 4, "coral", 5],
  [31, 86, 8, "blue", 3], [43, 17, 5, "lime", 7], [54, 61, 6, "coral", 1],
  [63, 8, 4, "blue", 6], [71, 78, 7, "lime", 4], [82, 27, 5, "coral", 8],
  [93, 68, 8, "blue", 2], [97, 15, 4, "lime", 5], [37, 48, 3, "ink", 7],
] as const;

export function EventsAtmosphere() {
  return (
    <div className="ev-atmosphere" aria-hidden="true">
      {ORBS.map(([left, top, size, tone, delay], index) => (
        <i
          key={`${left}-${top}-${index}`}
          className={`ev-atmosphere__orb is-${tone}`}
          style={{
            "--ev-orb-left": `${left}%`,
            "--ev-orb-top": `${top}%`,
            "--ev-orb-size": `${size}px`,
            "--ev-orb-delay": `${delay * -0.7}s`,
          } as CSSProperties}
        />
      ))}
      <span className="ev-atmosphere__line ev-atmosphere__line--one" />
      <span className="ev-atmosphere__line ev-atmosphere__line--two" />
    </div>
  );
}
