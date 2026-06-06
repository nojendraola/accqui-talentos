"use client";

// Thin interactive wrapper for the ambassador row controls. Kept purposely
// narrow — it owns only the active toggle so the Server Component renders
// everything else. Optimistic update gives instant visual feedback; the
// router.refresh() then syncs real state from the server.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setAmbassadorActive } from "@/app/admin/ambassadors/actions";

interface AmbassadorControlsProps {
  ambassadorId: string;
  initialActive: boolean;
}

export function AmbassadorControls({
  ambassadorId,
  initialActive,
}: AmbassadorControlsProps) {
  const router = useRouter();
  // Optimistic local state — flipped immediately on click.
  const [active, setActive] = useState(initialActive);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleToggle() {
    const next = !active;
    // Optimistic flip.
    setActive(next);
    setError(null);

    startTransition(async () => {
      try {
        await setAmbassadorActive(ambassadorId, next);
        router.refresh();
      } catch (err) {
        // Revert on failure and surface a brief message.
        setActive(!next);
        setError(err instanceof Error ? err.message : "Something went wrong.");
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label={active ? "Deactivate ambassador" : "Activate ambassador"}
        disabled={isPending}
        onClick={handleToggle}
        className={[
          // Track
          "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent",
          "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-navy)] focus-visible:ring-offset-2",
          "disabled:cursor-not-allowed disabled:opacity-50",
          active ? "bg-[var(--brand-navy)]" : "bg-[var(--brand-gray-admin)]/30",
        ].join(" ")}
      >
        {/* Thumb */}
        <span
          aria-hidden
          className={[
            "pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition-transform",
            active ? "translate-x-4" : "translate-x-0",
          ].join(" ")}
        />
      </button>

      {/* Inline error — shown only if the server action fails. */}
      {error && (
        <p className="text-[10px] text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
