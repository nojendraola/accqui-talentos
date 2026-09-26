// The desk's spin-the-wheel. Only offers with places left are on the wheel,
// each with equal odds. The server picks the winner from fresh counts; this
// module only draws the wheel and turns it so the winner stops under the
// pointer. The server still enforces every limit when the voucher is saved.
//
// One angle convention everywhere, so the drawing and the landing cannot
// disagree: "clock degrees", 0 at 12 o'clock, increasing clockwise, which is
// also the direction CSS rotate() turns. Segment i covers [i*s, (i+1)*s).

export type WheelOffer = { readonly key: string; readonly limit?: number | undefined; readonly issued: number };

export function wheelOffers<T extends WheelOffer>(offers: readonly T[]): T[] {
  return offers.filter((offer) => offer.limit === undefined || offer.issued < offer.limit);
}

const turn = (degrees: number) => ((degrees % 360) + 360) % 360;

/** A point on the wheel at a clock angle, in SVG coordinates (y grows downwards). */
export function pointAt(clockDegrees: number, radius: number, centre = 100): { x: number; y: number } {
  const radians = (clockDegrees * Math.PI) / 180;
  return { x: centre + radius * Math.sin(radians), y: centre - radius * Math.cos(radians) };
}

export function segmentArc(index: number, count: number): { start: number; end: number; middle: number } {
  const size = 360 / count;
  return { start: index * size, end: (index + 1) * size, middle: (index + 0.5) * size };
}

/** Which segment sits under the pointer at 12 o'clock after the wheel is turned by `rotation` degrees. */
export function segmentAt(rotation: number, count: number): number {
  return Math.min(count - 1, Math.floor(turn(-rotation) / (360 / count)));
}

/**
 * The rotation (mod 360) that rests segment `index` under the pointer.
 * `offset` moves the resting point within the segment, as a fraction of its
 * width, and is clamped well away from the edges so it never looks like a tie.
 */
export function restingAngle(index: number, count: number, offset = 0): number {
  const within = Math.max(-0.35, Math.min(0.35, offset));
  return turn(-(index + 0.5 + within) * (360 / count));
}

/** The next absolute rotation: always forward, at least `turns` full turns, ending on `index`. */
export function nextRotation(current: number, index: number, count: number, turns = 6, offset = 0): number {
  const base = current - turn(current);
  return base + turns * 360 + restingAngle(index, count, offset);
}
