import "server-only";

import { createCurrentReturnReminderAuthority } from "./rewards-return-reminders-authority-current";
import { createReturnReminderScheduledRun } from "./rewards-return-reminders-scheduled";
import { CloudSqlReturnReminderRepository } from "./rewards-return-reminders-cloud-sql";
import { platformCloudSqlExecutor } from "@/lib/platform/cloud-sql";

export function createCurrentReturnReminderRoute(dependencies: Parameters<typeof createReturnReminderScheduledRun>[0] = {}) {
  return async (request: Request): Promise<Response> => {
    const expires = Date.now() + 30_000;
    const environment = () => {
      const env = (dependencies.environment ?? (() => process.env))();
      return Date.now() < expires ? env : { ...env, REWARDS_RETURN_REMINDERS_ENABLED: "false" };
    };
    const authority = createCurrentReturnReminderAuthority({ environment });
    const run = createReturnReminderScheduledRun({ readCurrent: authority.readCurrent,
      selectDue: authority.selectDue, repository: new CloudSqlReturnReminderRepository(platformCloudSqlExecutor(), environment),
      ...dependencies, environment, batchLimit: 25 });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([run(request), new Promise<{ status: "refused"; code: "reminder_scheduler_unavailable" }>(resolve => {
      timer = setTimeout(() => resolve({ status: "refused", code: "reminder_scheduler_unavailable" }), 30_000);
    })]);
    if (timer) clearTimeout(timer);
    // Aggregate only; never disclose member/source IDs, addresses, grants or
    // per-recipient refusal detail from this publicly reachable controller.
    return Response.json(result.status === "processed" ? { status: "processed", processed: result.results.length,
      queued: result.results.filter(value => value.status === "queued").length,
      reconciliationRequired: result.results.filter(value => value.status === "reconciliation_required").length }
      : { status: "refused", code: result.code }, { status: result.status === "processed" ? 200 : 503,
      headers: { "Cache-Control": "private, no-store" } });
  };
}
