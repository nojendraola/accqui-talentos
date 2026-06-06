"use client";

// ContributorControls — interactive active/inactive toggle for a contributor row.
// Optimistic: flips locally immediately, reverts on server error.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setContributorActive } from "@/app/admin/contributors/actions";

interface ContributorControlsProps {
  id: string;
  active: boolean;
}

export function ContributorControls({ id, active: initialActive }: ContributorControlsProps) {
  const [active, setActive] = useState(initialActive);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function handleToggle() {
    const next = !active;

    // Optimistic update — flip immediately so the UI feels instant.
    setActive(next);

    startTransition(async () => {
      try {
        await setContributorActive(id, next);
        // router.refresh() re-fetches the Server Component tree so the list
        // stays in sync with the database (e.g. after filtering by active).
        router.refresh();
      } catch {
        // Revert on error.
        setActive(!next);
      }
    });
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={isPending}
      aria-label={active ? "Mark contributor as inactive" : "Mark contributor as active"}
      aria-pressed={active}
      className={[
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-gold)] disabled:cursor-wait disabled:opacity-60",
        active ? "bg-[var(--brand-navy)]" : "bg-[#CBD5E1]",
      ].join(" ")}
    >
      <span
        className={[
          "pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm ring-0 transition-transform",
          active ? "translate-x-[18px]" : "translate-x-[3px]",
        ].join(" ")}
      />
    </button>
  );
}
