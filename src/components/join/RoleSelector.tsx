"use client";

import { useState } from "react";
import { ROLE_CATEGORIES, MAX_ROLE_SELECTIONS } from "@/lib/constants/roles";

export function RoleSelector({
  value,
  onChange,
  otherValue,
  onOtherChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  otherValue: string;
  onOtherChange: (next: string) => void;
}) {
  const [warn, setWarn] = useState<string | null>(null);
  const selected = new Set(value);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) {
      next.delete(id);
      setWarn(null);
    } else {
      if (next.size >= MAX_ROLE_SELECTIONS) {
        setWarn(`You can pick up to ${MAX_ROLE_SELECTIONS} roles.`);
        return;
      }
      next.add(id);
    }
    onChange(Array.from(next));
  }

  const showOther = selected.has("other");

  return (
    <div className="space-y-6">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <div
          className="text-xs font-bold uppercase tracking-[0.14em]"
          style={{ color: "var(--brand-gray)" }}
        >
          Pick up to {MAX_ROLE_SELECTIONS}
        </div>
        <div
          className="text-xs font-bold uppercase tracking-[0.14em]"
          style={{ color: warn ? "var(--brand-rust)" : "var(--brand-gray)" }}
        >
          {warn ?? `${value.length} of ${MAX_ROLE_SELECTIONS} selected`}
        </div>
      </div>
      {ROLE_CATEGORIES.map((cat) => (
        <fieldset key={cat.id} className="space-y-2">
          <legend
            className="text-xs font-bold uppercase tracking-[0.18em] mb-3 pb-2 border-b border-[var(--brand-ink)]/20 w-full"
            style={{ color: "var(--brand-rust)" }}
          >
            {cat.label}
          </legend>
          <div className="flex flex-wrap gap-2">
            {cat.roles.map((role) => {
              const isSelected = selected.has(role.id);
              return (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggle(role.id)}
                  className={`px-4 py-2.5 text-sm font-medium border-2 transition-colors ${
                    isSelected
                      ? "bg-[var(--brand-ink)] text-[var(--brand-cream)] border-[var(--brand-ink)]"
                      : "bg-transparent border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ochre)]/40"
                  }`}
                >
                  {role.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      {showOther && (
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-[0.14em] block mb-2">
            Please specify
          </span>
          <input
            type="text"
            value={otherValue}
            onChange={(e) => onOtherChange(e.target.value)}
            placeholder="e.g. Founding PM"
            className="w-full px-4 py-3 text-base border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] focus:outline-none focus:border-[var(--brand-rust)]"
          />
        </label>
      )}
    </div>
  );
}
