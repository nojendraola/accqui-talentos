import "server-only";
import { z } from "zod";

const location = z.object({
  name: z.string().min(1).max(200),
  area: z.string().min(1).max(16),
  primary: z.boolean(),
}).strict();

const partner = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  description: z.string().max(2_000),
  tags: z.array(z.string().max(80)).max(30),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  locations: z.array(location).min(1).max(50),
}).strict();

const offer = z.object({
  id: z.uuid(),
  partnerId: z.uuid(),
  partnerName: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
  title: z.string().min(1).max(200),
  description: z.string().max(2_000),
  type: z.enum(["discount", "cashback", "gift", "points_bonus"]),
  validTo: z.iso.date(),
}).strict();

const publicCatalogue = z.object({
  partners: z.array(partner).max(50),
  offers: z.array(offer).max(50),
}).strict();

export type PublicCatalogue = z.infer<typeof publicCatalogue>;

function rewardsOrigin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new Error("Rewards service is not configured");
  const url = new URL(raw);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("Rewards service must use HTTPS");
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Rewards service URL is invalid");
  }
  return url.origin;
}

export async function getPublicCatalogue(): Promise<PublicCatalogue> {
  const response = await fetch(`${rewardsOrigin()}/v1/public/catalogue`, {
    headers: { accept: "application/json" },
    next: { revalidate: 300 },
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Rewards public catalogue returned ${response.status}`);
  return publicCatalogue.parse(await response.json());
}
