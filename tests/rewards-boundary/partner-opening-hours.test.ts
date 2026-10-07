import { describe, expect, it } from "vitest";
import { parsePartnerOpeningHours } from "@/lib/rewards/partner-opening-hours";

function form(periods: [string, string][]) {
  const data = new FormData();
  for (const [opens, closes] of periods) { data.append("opens-1", opens); data.append("closes-1", closes); }
  return data;
}

describe("split business opening periods", () => {
  it("retains every same-day period including overnight", () => {
    expect(parsePartnerOpeningHours(form([["09:00", "12:00"], ["17:00", "02:00"], ["", ""]]))).toEqual({ success: true, hours: [
      { day: 1, opens: "09:00", closes: "12:00" }, { day: 1, opens: "17:00", closes: "02:00" },
    ] });
  });
  it.each([["09:00", ""], ["", "17:00"], ["24:00", "17:00"], ["9:00", "17:00"], ["09:60", "17:00"]])("rejects the entire schedule for an incomplete/invalid period %s–%s", (opens, closes) => {
    expect(parsePartnerOpeningHours(form([["08:00", "12:00"], [opens, closes]]))).toMatchObject({ success: false });
  });
  it("rejects mismatched repeated fields", () => {
    const data = form([["08:00", "12:00"]]); data.append("opens-1", "18:00");
    expect(parsePartnerOpeningHours(data)).toMatchObject({ success: false });
  });
  it("keeps a fully empty schedule explicit", () => expect(parsePartnerOpeningHours(form([["", ""]]))).toEqual({ success: true, hours: [] }));
});
