import { vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";

export type Query = { table: string; operations: [string, unknown[]][] };
export type Response = { data: unknown; count?: number | null; error: null | { message: string } };
export const outage = { data: null, count: null, error: { message: "simulated read failure" } };
export const empty = { data: [], count: 0, error: null };

export function mockDb(resolve: (query: Query) => Response = () => empty) {
  const queries: Query[] = [];
  const from = vi.fn((table: string) => {
    const query: Query = { table, operations: [] };
    queries.push(query);
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "is", "not", "or", "order", "limit", "range", "maybeSingle", "insert", "update", "delete"]) {
      chain[method] = (...args: unknown[]) => { query.operations.push([method, args]); return chain; };
    }
    chain.then = (success: (value: Response) => unknown, failure?: (reason: unknown) => unknown) => Promise.resolve(resolve(query)).then(success, failure);
    return chain;
  });
  const getUser = vi.fn(async () => ({ data: { user: { id: "actor", email: "actor@example.test" } }, error: null }));
  return { db: { from, auth: { getUser } } as unknown as SupabaseClient<Database>, from, getUser, queries };
}

export function operation(query: Query, name: string, column?: string) {
  return query.operations.find(([method, args]) => method === name && (column === undefined || args[0] === column))?.[1];
}
