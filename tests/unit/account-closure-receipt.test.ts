import { describe, expect, it } from "vitest";
import {
  ACCOUNT_CLOSURE_RECEIPT_MAX_AGE_MS,
  readAccountClosureReceipt,
  stashAccountClosureReceipt,
  type AccountClosureStore,
} from "@/lib/auth/account-closure-receipt";

function memoryStore(): AccountClosureStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

const now = Date.UTC(2026, 9, 10, 10, 0, 0);

describe("account closure receipt (tab-scoped, never a URL)", () => {
  it.each(["deleted", "cleanup_pending", "session_not_cleared"] as const)("round-trips a fresh %s receipt", (status) => {
    const store = memoryStore();
    stashAccountClosureReceipt(status, store, now);
    expect(readAccountClosureReceipt(store, now + 1_000)).toBe(status);
  });

  it.each(["identity_pending", "unconfirmed", "DELETED", ""])("ignores an unknown stored status %j", (status) => {
    const store = memoryStore();
    store.setItem("accqui:rewards-account-closure", JSON.stringify({ status, at: now }));
    expect(readAccountClosureReceipt(store, now)).toBeNull();
  });

  it("forgets an earlier receipt when told null", () => {
    const store = memoryStore();
    stashAccountClosureReceipt("cleanup_pending", store, now);
    stashAccountClosureReceipt(null, store, now);
    expect(readAccountClosureReceipt(store, now)).toBeNull();
    expect(store.values.size).toBe(0);
  });

  it("ignores a stale or future-dated receipt", () => {
    const store = memoryStore();
    stashAccountClosureReceipt("cleanup_pending", store, now);
    expect(readAccountClosureReceipt(store, now + ACCOUNT_CLOSURE_RECEIPT_MAX_AGE_MS + 1)).toBeNull();
    expect(readAccountClosureReceipt(store, now - 61_000)).toBeNull();
  });

  it.each([
    "not json",
    JSON.stringify({ status: "identity_pending", at: now }),
    JSON.stringify({ status: "closed", at: now }),
    JSON.stringify({ status: "cleanup_pending" }),
    JSON.stringify(["cleanup_pending", now]),
    "null",
  ])("refuses an unrecognised stored value %s", (raw) => {
    const store = memoryStore();
    store.setItem("accqui:rewards-account-closure", raw);
    expect(readAccountClosureReceipt(store, now)).toBeNull();
  });

  it("treats missing or throwing storage as no receipt and never throws", () => {
    const throwing: AccountClosureStore = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(() => stashAccountClosureReceipt("cleanup_pending", throwing, now)).not.toThrow();
    expect(() => stashAccountClosureReceipt(null, throwing, now)).not.toThrow();
    expect(readAccountClosureReceipt(throwing, now)).toBeNull();
    expect(readAccountClosureReceipt(null, now)).toBeNull();
  });
});
