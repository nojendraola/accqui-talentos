// A QR-SHAPED PLACEHOLDER. NOT A QR CODE, AND NOT A TICKET CREDENTIAL.
//
// Read this before reusing the component anywhere:
//
// This draws a deterministic pattern of squares from a string hash. It is not
// QR-encoded, carries no payload, and cannot be decoded by any reader. It exists
// so the design review can see where a credential sits on the ticket, at the
// right size and contrast, without a QR library being added as a dependency and
// without anything that could be mistaken for a real ticket.
//
// A REAL Accqui ticket credential is a signed payload — version, key id, ticket
// id, event id and a digital signature — verified by the Accqui scanner against
// a public key in a prepared event pack, with admission recorded durably before
// any success is shown. None of that exists yet. If it did, generating it in a
// browser component would be the wrong place for it regardless: private signing
// keys stay server-side.
//
// The visible NOT VALID FOR ENTRY label is part of the component, not the page,
// so it cannot be left off by a caller.

/** FNV-1a. A display hash, chosen because it is small and stable across renders
 *  — explicitly NOT a security primitive and never used as one. */
function hash(seed: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

function cells(seed: string, grid: number): boolean[] {
  const out: boolean[] = [];
  let state = hash(seed) || 1;
  for (let index = 0; index < grid * grid; index += 1) {
    // xorshift32, for a stable spread of filled cells.
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    out.push((state & 3) === 0);
  }
  return out;
}

export function DemoQr({ seed, size = 148 }: { seed: string; size?: number }) {
  const grid = 21;
  const filled = cells(seed, grid);
  const unit = 100 / grid;

  // Finder-style corner squares, so it reads as "a code goes here" at a glance.
  const finders = [
    [0, 0],
    [grid - 7, 0],
    [0, grid - 7],
  ] as const;

  function inFinder(row: number, column: number): boolean {
    return finders.some(([fx, fy]) => column >= fx && column < fx + 7 && row >= fy && row < fy + 7);
  }

  return (
    <figure style={{ margin: 0, display: "grid", gap: 8, justifyItems: "center" }}>
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        role="img"
        aria-label="Sample ticket code placeholder. This is not a scannable code and is not valid for entry."
        style={{ background: "#fff", borderRadius: 8, display: "block" }}
      >
        {filled.map((on, index) => {
          const row = Math.floor(index / grid);
          const column = index % grid;
          if (!on || inFinder(row, column)) return null;
          return (
            <rect
              key={index}
              x={column * unit}
              y={row * unit}
              width={unit}
              height={unit}
              fill="#101425"
            />
          );
        })}
        {finders.map(([fx, fy]) => (
          <g key={`${fx}-${fy}`}>
            <rect
              x={fx * unit}
              y={fy * unit}
              width={unit * 7}
              height={unit * 7}
              fill="none"
              stroke="#101425"
              strokeWidth={unit}
            />
            <rect
              x={(fx + 2) * unit}
              y={(fy + 2) * unit}
              width={unit * 3}
              height={unit * 3}
              fill="#101425"
            />
          </g>
        ))}
      </svg>
      <figcaption className="ev-void">Sample image · not valid for entry</figcaption>
    </figure>
  );
}
