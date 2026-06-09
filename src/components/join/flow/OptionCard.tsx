"use client";

// Rich selectable option card for the flow (single / multi / yes-no screens).
// aiApply-style: optional icon + label + sublabel + a check circle that
// fills when selected. Styled via .play-optcard in flow.css.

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
  return (
    <button
      type="button"
      className="play-optcard"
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
    </button>
  );
}
