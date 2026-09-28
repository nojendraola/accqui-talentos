import "server-only";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 10;
type Bucket = { startedAt: number; count: number };

// A bounded Cloud Run instance-local guard prevents accidental rapid retries;
// Vertex AI project quotas remain the cross-instance cost ceiling. No identity,
// deal text or other personal data is persisted.
const buckets = new Map<string, Bucket>();

export function consumeDealAssistantQuota(partnerId: string, now = Date.now()): boolean {
  if (buckets.size > 1_000) {
    for (const [key, bucket] of buckets) if (now - bucket.startedAt >= WINDOW_MS) buckets.delete(key);
  }
  const current = buckets.get(partnerId);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    buckets.set(partnerId, { startedAt: now, count: 1 });
    return true;
  }
  if (current.count >= MAX_REQUESTS) return false;
  current.count += 1;
  return true;
}
