import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import {
  CAREER_VACANCIES,
  CLOSING_AT_ISO,
  CLOSING_LABEL,
  CLOSING_SHORT,
  INFORMAL_CONTACT,
  closingLine,
  informalContactLine,
} from "@/lib/careers/vacancies";
import { generateVacancyPdf } from "@/lib/pdf/vacancyPdf";

describe("closing date and informal contact", () => {
  it("keeps the hand-written closing labels in step with the ISO source of truth", () => {
    const at = new Date(CLOSING_AT_ISO);
    const uk = new Intl.DateTimeFormat("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Europe/London",
    }).formatToParts(at);
    const part = (type: string) => uk.find((p) => p.type === type)?.value;

    expect(CLOSING_LABEL).toBe(
      `${part("weekday")} ${part("day")} ${part("month")} ${part("year")} at ${part("hour")}:${part("minute")}`,
    );
    expect(CLOSING_SHORT).toBe(
      `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")}`,
    );
    for (const vacancy of CAREER_VACANCIES) {
      expect(vacancy.closing).toBe(CLOSING_LABEL);
    }
  });

  it("names a real person with a title and an accqui.com address", () => {
    expect(INFORMAL_CONTACT.name).toMatch(/\S+\s+\S+/);
    expect(INFORMAL_CONTACT.title).toBeTruthy();
    expect(INFORMAL_CONTACT.email).toMatch(/^[^@\s]+@accqui\.com$/);
    expect(informalContactLine()).toContain(INFORMAL_CONTACT.email);
    expect(closingLine()).toContain(CLOSING_LABEL);
    expect(closingLine()).toMatch(/subject to change/);
  });
});

describe("vacancy PDF", () => {
  it("builds a valid, multi-section PDF for every vacancy", async () => {
    for (const vacancy of CAREER_VACANCIES) {
      const bytes = await generateVacancyPdf({
        vacancy,
        pageUrl: `https://accqui.com/careers/${vacancy.id}`,
        generatedAt: new Date("2026-09-06T12:00:00Z"),
      });
      expect(bytes.byteLength).toBeGreaterThan(2_000);
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");

      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
      expect(doc.getTitle()).toContain(vacancy.title);
    }
  });

  it("does not throw on characters outside WinAnsi", async () => {
    const vacancy = { ...CAREER_VACANCIES[0], summary: "Emoji 🚀 and CJK 日本語 survive." };
    const bytes = await generateVacancyPdf({
      vacancy,
      pageUrl: "https://accqui.com/careers/test",
      generatedAt: new Date(),
    });
    expect(bytes.byteLength).toBeGreaterThan(1_000);
  });
});
