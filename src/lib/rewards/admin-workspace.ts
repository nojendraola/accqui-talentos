import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { cache } from "react";
import { z } from "zod";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { requireRewardsSuperAdmin } from "./partner-access";
import { rewardsApiBearerCredential } from "./api-credential";
import { workspacePageSchemas, workspaceSummarySchema, type WorkspaceResource, type WorkspaceQuery } from "./admin-workspace-contract";

export type WorkspaceResult<T> = { state: "ready"; data: T } | { state: "disabled" | "forbidden" | "unavailable" };

export const workspaceAdminCredential = cache(async (): Promise<WorkspaceResult<string>> => {
  if (!isSuperAdminOperationsEnabled()) return { state: "disabled" };
  try {
    await requireRewardsSuperAdmin();
    return { state: "ready", data: await rewardsApiBearerCredential() };
  } catch { return { state: "forbidden" }; }
});

/** Verified session stays server-side; independent API authorization remains required. */
export async function readWorkspace<T>(path: string, schema: z.ZodType<T>, fetcher: typeof fetch = fetch): Promise<WorkspaceResult<T>> {
  const credential = await workspaceAdminCredential();
  if (credential.state !== "ready") return credential;
  try {
    const base = process.env.REWARDS_API_BASE_URL?.trim();
    if (!base) return { state: "unavailable" };
    const origin = new URL(base);
    if (origin.username || origin.password || origin.search || origin.hash ||
      (process.env.NODE_ENV === "production" && origin.protocol !== "https:")) return { state: "unavailable" };
    const response = await rewardsApiFetch(new URL(path, origin.origin), {
      headers: { authorization: `Bearer ${credential.data}`, accept: "application/json" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
    }, fetcher);
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 503) {
      const failure = z.object({ code: z.string() }).safeParse(await response.json());
      return { state: failure.success && failure.data.code === "web_operations_unavailable" ? "disabled" : "unavailable" };
    }
    if (!response.ok) return { state: "unavailable" };
    const parsed = schema.safeParse(await response.json());
    return parsed.success ? { state: "ready", data: parsed.data } : { state: "unavailable" };
  } catch { return { state: "unavailable" }; }
}

export const getWorkspaceSummary = cache(() => readWorkspace("/v1/web/admin/ops/workspace/summary", workspaceSummarySchema));

export function listWorkspaceRecords<R extends WorkspaceResource>(resource: R, query: WorkspaceQuery, fetcher?: typeof fetch) {
  const parameters = new URLSearchParams({ limit: "25" });
  for (const key of ["status", "search", "cursor"] as const) if (query[key]) parameters.set(key, query[key]!);
  const schema = workspacePageSchemas[resource] as unknown as z.ZodType<z.infer<(typeof workspacePageSchemas)[R]>>;
  return readWorkspace(`/v1/web/admin/ops/workspace/${resource}?${parameters}`, schema, fetcher);
}
