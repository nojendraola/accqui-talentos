import "server-only";

import { platformCloudSqlExecutor } from "@/lib/platform/cloud-sql";
import { CloudSqlMessagingRepository } from "./cloud-sql";
import { resolveMessagingStore } from "./selector";
import { MarketingBoundaryError, marketingSurface, type MarketingEnvironment, type MarketingSuppressionRepository } from "./marketing-contract";

export function marketingSuppressionRepository(env: MarketingEnvironment = process.env): MarketingSuppressionRepository {
  if (marketingSurface(env) !== "rewards" || resolveMessagingStore(env) !== "cloud-sql") throw new MarketingBoundaryError();
  return new CloudSqlMessagingRepository(platformCloudSqlExecutor());
}
