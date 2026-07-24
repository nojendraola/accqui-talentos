"use client";

// DesignPlay — Accqui's homepage. Interactive + playful, personalised to the
// product (the move-in documentation tool), the renting-injustice story, and
// the brand voice. Composed from seven self-contained interactive sections.
// HeroPlay mounts the CursorGlow + sticky nav.

import { HeroPlay } from "../play/HeroPlay";
import { TheStakes } from "../play/TheStakes";
import { BeliefSection } from "../play/BeliefSection";
import { MoveInStudio } from "../play/MoveInStudio";
import { Toolkit } from "../play/Toolkit";
import { LettersLab } from "../play/LettersLab";
import { VoicesWall } from "../play/VoicesWall";
import { ClosingMovement } from "../play/ClosingMovement";

export function DesignPlay() {
  return (
    <div className="dsgn-play">
      {/* Skip-to-content for keyboard / screen-reader users.
          Group 8 fix (audit A10): previous href="#main" landed past the
          hero, so keyboard users skipping nav arrived BELOW the h1.
          Now targets the hero header itself (HeroPlay assigns
          id="hero-content"), bypassing only the sticky nav and landing
          at the actual content start. */}
      <a href="#hero-content" className="play-skip">
        Skip to content
      </a>
      <HeroPlay />
      {/* Everything below the nav lives inside a semantic <main> landmark. */}
      <main id="main">
        <VoicesWall />
        <TheStakes />
        {/* The founding belief ("why") — sits between the stakes and the
            product movements: the page states the problem, takes a breath,
            then shows what's being built. */}
        <BeliefSection />
        <MoveInStudio />
        <LettersLab />
        <Toolkit />
        <ClosingMovement />
      </main>
    </div>
  );
}
