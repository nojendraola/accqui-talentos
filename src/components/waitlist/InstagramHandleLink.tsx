import { INSTAGRAM_ACCOUNT } from "@/lib/waitlist/giveaway";

// Every prominent "@accqui.ai" on the giveaway landing is this link. Opens the
// account in a new tab with rel="noopener noreferrer"; the visually hidden
// suffix gives screen-reader users the destination and the new-tab behaviour.
export function InstagramHandleLink({ className = "gw-ig" }: { className?: string }) {
  return (
    <a href={INSTAGRAM_ACCOUNT.url} target="_blank" rel="noopener noreferrer" className={className}>
      @{INSTAGRAM_ACCOUNT.handle}
      <span className="gw-sr"> on Instagram (opens in a new tab)</span>
    </a>
  );
}
