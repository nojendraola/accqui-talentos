"use client";

import { useState } from "react";
import type { PartnerOpeningHour } from "@/lib/rewards/partner-opening-hours";

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function PartnerOpeningHoursEditor({ hours }: { hours: readonly PartnerOpeningHour[] }) {
  const [extra, setExtra] = useState<Record<number, number>>({});
  return <fieldset className="partner-hours"><legend>Opening hours</legend>
    <p>Add both times for each period. Clear both times to remove a period.</p>
    {dayNames.map((name, day) => {
      const periods = hours.filter(item => item.day === day);
      const count = Math.max(1, periods.length) + (extra[day] ?? 0);
      return <div key={day} style={{ display: "block" }}>
        {Array.from({ length: count }, (_, index) => <div key={index}>
          <span>{name} · {index + 1}</span>
          <input aria-label={`${name} opening time ${index + 1}`} name={`opens-${day}`} type="time" defaultValue={periods[index]?.opens ?? ""} />
          <span>to</span>
          <input aria-label={`${name} closing time ${index + 1}`} name={`closes-${day}`} type="time" defaultValue={periods[index]?.closes ?? ""} />
        </div>)}
        <button type="button" className="portal-secondary" onClick={() => setExtra(current => ({ ...current, [day]: (current[day] ?? 0) + 1 }))}>Add {name} period</button>
      </div>;
    })}
  </fieldset>;
}
