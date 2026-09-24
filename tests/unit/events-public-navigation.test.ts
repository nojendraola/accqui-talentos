import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }));

import HomePage from "@/app/page";
import PublicCatalogueLayout from "@/app/discover/layout";
import PartnersPage from "@/app/partners/page";
import RentRewardsLanding from "@/app/rent-rewards/page";
import { PublicNav } from "@/components/marketing/PublicNav";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";

const ORIGINAL_SURFACE = process.env.EVENTS_SURFACE_ENABLED;

function setEventsSurface(value: string | undefined) {
  if (value === undefined) delete process.env.EVENTS_SURFACE_ENABLED;
  else process.env.EVENTS_SURFACE_ENABLED = value;
}

function expectEventsLink(markup: string, visible: boolean) {
  expect(markup.includes('href="/events"')).toBe(visible);
  expect(markup.includes(">Events<")).toBe(visible);
}

afterEach(() => {
  setEventsSurface(ORIGINAL_SURFACE);
});

describe("feature-aware public Events navigation", () => {
  for (const disabledValue of [undefined, "false", "TRUE", "1", " true"]) {
    it(`hides every shared Events link when the flag is ${String(disabledValue)}`, async () => {
      setEventsSurface(disabledValue);

      const pages = await Promise.all([
        PublicNav({}),
        PublicCatalogueLayout({ children: createElement("div", null, "Catalogue") }),
        PartnersPage(),
        RentRewardsLanding(),
      ]);

      for (const page of pages) {
        expectEventsLink(renderToStaticMarkup(page), false);
      }

      const home = await HomePage();
      expect(home.props.eventsEnabled).toBe(false);
      expectEventsLink(
        renderToStaticMarkup(DesignPlay({ eventsEnabled: home.props.eventsEnabled })),
        false,
      );
    });
  }

  it("shows Events across every shared public navigation only for exact true", async () => {
    setEventsSurface("true");

    const pages = await Promise.all([
      PublicNav({}),
      PublicCatalogueLayout({ children: createElement("div", null, "Catalogue") }),
      PartnersPage(),
      RentRewardsLanding(),
    ]);

    for (const page of pages) {
      expectEventsLink(renderToStaticMarkup(page), true);
    }

    const home = await HomePage();
    expect(home.props.eventsEnabled).toBe(true);
    expectEventsLink(
      renderToStaticMarkup(DesignPlay({ eventsEnabled: home.props.eventsEnabled })),
      true,
    );
  });
});
