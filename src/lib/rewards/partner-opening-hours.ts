import { z } from "zod";

export const partnerOpeningHourSchema = z.object({
  day: z.number().int().min(0).max(6),
  opens: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  closes: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
export type PartnerOpeningHour = z.infer<typeof partnerOpeningHourSchema>;
export type PartnerOpeningHoursResult =
  | { success: true; hours: PartnerOpeningHour[] }
  | { success: false; fieldErrors: Record<string, string> };

/** Repeated fields retain split periods; an incomplete period never becomes closed. */
export function parsePartnerOpeningHours(form: Pick<FormData, "getAll">): PartnerOpeningHoursResult {
  const hours: PartnerOpeningHour[] = [];
  const fieldErrors: Record<string, string> = {};
  for (let day = 0; day < 7; day++) {
    const opens = form.getAll(`opens-${day}`);
    const closes = form.getAll(`closes-${day}`);
    if (opens.length !== closes.length) {
      fieldErrors[`opens-${day}`] = "Add both opening and closing times for every period.";
      continue;
    }
    opens.forEach((start, index) => {
      const end = closes[index];
      if (start === "" && end === "") return;
      const parsed = partnerOpeningHourSchema.safeParse({ day, opens: start, closes: end });
      if (!parsed.success) {
        fieldErrors[`opens-${day}`] = "Add a valid opening and closing time for every period.";
        fieldErrors[`closes-${day}`] = fieldErrors[`opens-${day}`];
      } else hours.push(parsed.data);
    });
  }
  return Object.keys(fieldErrors).length ? { success: false, fieldErrors } : { success: true, hours };
}
