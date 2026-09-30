import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ claim: vi.fn(), clipboard: vi.fn(), state: vi.fn() }));
vi.mock("@/app/app/referrals/actions", () => ({ claimReferral: mocks.claim }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  // Isolate the copy handler without a browser, clipboard mutation or server
  // action. These are handler-unit checks, not React hydration/E2E evidence.
  useState: (initial: unknown) => [initial, mocks.state],
  useActionState: () => [{ status: "idle", message: "" }, mocks.claim, false],
}));
import { ReferralAttributionPanel } from "@/components/rewards/ReferralAttributionPanel";

type ElementProps = { children?: ReactNode; href?: string; type?: string; onClick?: () => Promise<void> };
function findElement(node: ReactNode, predicate: (element: ReactElement<ElementProps>) => boolean): ReactElement<ElementProps> | undefined {
  if (!isValidElement<ElementProps>(node)) return undefined;
  if (predicate(node)) return node;
  let found: ReactElement<ElementProps> | undefined;
  Children.forEach(node.props.children, (child) => { found ??= findElement(child, predicate); });
  return found;
}

const origin = "https://rewards.example.test";
const ownCode = `ref_${"A".repeat(43)}`;
const incomingCode = `ref_${"B".repeat(43)}`;
function panel() {
  return ReferralAttributionPanel({
    summary: { code: ownCode, invitedCount: 3, verifiedCount: 2, honouredCount: 1 },
    incomingCode, invalidLink: false, idempotencyKey: "22eaa74d-d73b-4fcd-98e8-b74e52b5d815",
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("window", { location: { origin } });
  vi.stubGlobal("navigator", { clipboard: { writeText: mocks.clipboard } });
  mocks.clipboard.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe("referral panel's manual auth-entry copy handler", () => {
  it("displays and explicitly copies the same own-code auth entry, with no reauth or claim", async () => {
    const view = panel();
    const link = findElement(view, (element) => element.type === "a")!;
    const copy = findElement(view, (element) => element.type === "button" && element.props.type === "button")!;
    expect(link.props.href).toBe(`/auth/signin?next=${encodeURIComponent(`/app/referrals?ref=${ownCode}`)}`);
    expect(mocks.clipboard).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
    await copy.props.onClick!();
    expect(mocks.clipboard).toHaveBeenCalledWith(new URL(link.props.href!, origin).href);
    const copied = new URL(mocks.clipboard.mock.calls[0][0]);
    expect(copied.pathname).toBe("/auth/signin");
    expect(copied.searchParams.has("reauth")).toBe(false);
    expect(copied.searchParams.get("next")).toBe(`/app/referrals?ref=${ownCode}`);
    expect(copied.href).not.toContain(incomingCode);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("keeps an unchanged manual link when clipboard access is refused, without submitting a claim", async () => {
    mocks.clipboard.mockRejectedValue(new Error("clipboard unavailable"));
    const view = panel();
    const copy = findElement(view, (element) => element.type === "button" && element.props.type === "button")!;
    await copy.props.onClick!();
    expect(mocks.state).toHaveBeenCalledWith(expect.stringContaining("Copy link address"));
    expect(findElement(view, (element) => element.type === "a")!.props.href).toBe(`/auth/signin?next=${encodeURIComponent(`/app/referrals?ref=${ownCode}`)}`);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
