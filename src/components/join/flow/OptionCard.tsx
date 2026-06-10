"use client";

// Selectable option row for the flow (single / multi / yes-no screens).
// Reference anatomy: slim white row, centred text, hairline border;
// selected = blue border + tint. The check circle renders ONLY on
// multi-select (where selection state must persist visibly) — single
// selects auto-advance, so the border/tint is enough.
// Options with a sublabel get the --detailed variant (left-aligned).

import type { ScreenOption } from "./screens";

export function OptionCard({
  option,
  selected,
  multi,
  onSelect,
}: {
  option: ScreenOption;
  selected: boolean;
  /** true = checkbox semantics (aria-pressed), false = radio (aria-checked) */
  multi?: boolean;
  onSelect: () => void;
}) {
  const ariaProps = multi
    ? { "aria-pressed": selected }
    : { role: "radio", "aria-checked": selected };
  const detailed = !!option.sublabel;
  return (
    <button
      type="button"
      className={`play-optcard${detailed ? " play-optcard--detailed" : ""}`}
      onClick={onSelect}
      {...ariaProps}
    >
      {option.icon ? (
        <span className="play-optcard__icon" aria-hidden="true">
          {option.icon}
        </span>
      ) : null}
      <span className="play-optcard__body">
        <span className="play-optcard__label">{option.label}</span>
        {option.sublabel ? (
          <span className="play-optcard__sub">{option.sublabel}</span>
        ) : null}
      </span>
      {multi ? (
        <span className="play-optcard__check" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
            <path
              d="M3.5 8.5l3 3 6-7"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      ) : null}
    </button>
  );
}
