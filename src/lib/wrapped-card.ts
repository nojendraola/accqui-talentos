// Canvas renderer for the shareable "Your Tenancy, Wrapped" image.
//
// Deliberately ANONYMOUS: it draws the area, the ratings/answers, the top flag,
// and the derived persona — never the name, email, or full address. Same
// anonymity promise as the public reviews. Pure (no React, no DOM beyond the
// passed canvas) so it can be unit-reasoned about and reused by a preview.

export type WrappedData = {
  area: string;
  overallRating: number;
  stayLength: string;
  rentAmount: string;
  rentAgain: string;
  topFlag: string | null;
  personaName: string; // may include a trailing emoji
  personaBlurb: string;
};

const W = 1080;
const H = 1350;
const PAD = 90;

const SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, system-ui, sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

// Emoji render as tofu boxes on some canvas engines — strip them for the image.
function stripEmoji(s: string): string {
  return s
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{FE00}-\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Returns false if the 2D context couldn't be obtained (nothing drawn), so the
// caller can bail instead of sharing a blank image.
export function drawWrappedCard(
  canvas: HTMLCanvasElement,
  d: WrappedData,
): boolean {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  // Ground + top accent
  ctx.fillStyle = "#0B1226";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#2D5BFF";
  ctx.fillRect(0, 0, W, 12);

  // Wordmark
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 42px ${SANS}`;
  ctx.fillText("Accqui", PAD, 120);

  // Eyebrow
  ctx.fillStyle = "#F5A623";
  ctx.font = `700 26px ${MONO}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = "5px";
  ctx.fillText("YOUR TENANCY, WRAPPED", PAD, 210);
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";

  // Area headline — shrink to fit so long town names don't overflow the card.
  const areaText = stripEmoji(d.area) || "Your place";
  let areaSize = 88;
  ctx.font = `800 ${areaSize}px ${SANS}`;
  while (areaSize > 44 && ctx.measureText(areaText).width > W - 2 * PAD) {
    areaSize -= 4;
    ctx.font = `800 ${areaSize}px ${SANS}`;
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(areaText, PAD, 320);

  // Overall stars
  const filled = Math.max(0, Math.min(5, Math.round(d.overallRating || 0)));
  ctx.font = `86px ${SANS}`;
  let x = PAD;
  for (let i = 1; i <= 5; i++) {
    ctx.fillStyle = i <= filled ? "#F5A623" : "rgba(255,255,255,0.18)";
    ctx.fillText("★", x, 440);
    x += ctx.measureText("★").width + 10;
  }

  // Detail rows
  const rows: Array<[string, string]> = [
    ["Lived here", d.stayLength],
    ["Monthly rent", d.rentAmount],
    ["Rent again?", d.rentAgain],
    ["Top flag", d.topFlag ?? ""],
  ].filter(
    ([, v]) => v && v.trim() !== "" && v !== "Prefer not to say",
  ) as Array<[string, string]>;

  let y = 570;
  for (const [k, v] of rows) {
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y - 46);
    ctx.lineTo(W - PAD, y - 46);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `500 36px ${SANS}`;
    ctx.fillText(k, PAD, y);

    ctx.textAlign = "right";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `600 36px ${SANS}`;
    ctx.fillText(stripEmoji(v), W - PAD, y);
    y += 96;
  }
  ctx.textAlign = "left";

  // Persona block
  const persona = stripEmoji(d.personaName) || "The Straight-Talker";
  const blurb = stripEmoji(d.personaBlurb);
  const boxY = y + 10;
  ctx.font = `400 30px ${SANS}`;
  const blurbLines = wrapLines(ctx, blurb, W - 2 * PAD - 80);
  const boxH = 130 + blurbLines.length * 42;
  roundRect(ctx, PAD, boxY, W - 2 * PAD, boxH, 28);
  ctx.fillStyle = "rgba(198,242,78,0.14)";
  ctx.fill();
  ctx.strokeStyle = "rgba(198,242,78,0.35)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = "#C6F24E";
  ctx.font = `800 46px ${SANS}`;
  ctx.fillText(`You're ${persona}`, PAD + 40, boxY + 74);
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.font = `400 30px ${SANS}`;
  blurbLines.forEach((ln, i) => {
    ctx.fillText(ln, PAD + 40, boxY + 122 + i * 42);
  });

  // Footer
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = `500 28px ${SANS}`;
  ctx.fillText("Reviewed anonymously · accqui.com", PAD, H - 150);
  ctx.fillStyle = "#F5A623";
  ctx.font = `700 32px ${SANS}`;
  ctx.fillText("Review your rent, win Diljit Dosanjh tickets", PAD, H - 100);
  return true;
}
