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
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: "11px",
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: "0.14em",
            color: "var(--muted)",
          }}
        >
          Pick up to {MAX_ROLE_SELECTIONS}
        </span>
        <span
          style={{
            fontSize: "11px",
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: "0.14em",
            // --error (not --coral): coral is 2.97:1 on paper and is documented
            // as decorative-only, never for text. This is a warning message.
            color: warn ? "var(--error)" : "var(--muted)",
          }}
        >
          {warn ?? `${value.length} of ${MAX_ROLE_SELECTIONS} selected`}
        </span>
      </div>
      {ROLE_CATEGORIES.map((cat) => (
        <fieldset key={cat.id} style={{ border: "none", padding: 0, margin: 0 }}>
          <legend
            style={{
              fontSize: "11px",
              fontWeight: 800,
              textTransform: "uppercase",
              letterSpacing: "0.18em",
              color: "var(--blue)",
              marginBottom: "12px",
              paddingBottom: "8px",
              borderBottom: "1px solid var(--line)",
              width: "100%",
              display: "block",
            }}
          >
            {cat.label}
          </legend>
          <div className="play-chip-group">
            {cat.roles.map((role) => {
              const isSelected = selected.has(role.id);
              return (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggle(role.id)}
                  className="play-chip"
                >
                  {isSelected && (
                    <span className="play-chip__tick" aria-hidden="true">
                      ✓
                    </span>
                  )}
                  {role.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      {showOther && (
        <label className="play-field">
          <span className="play-field__label">Please specify</span>
          <input
            type="text"
            value={otherValue}
            onChange={(e) => onOtherChange(e.target.value)}
            placeholder="e.g. Founding PM"
            className="play-input"
          />
        </label>
      )}
    </div>
  );
}
