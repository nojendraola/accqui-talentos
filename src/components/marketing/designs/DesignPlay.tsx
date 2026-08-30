"use client";

// Accqui's original expressive homepage, focused on the three live journeys.
// The visual system stays playful and renter-led; dormant product experiments
// are deliberately not mounted here.

import { HeroPlay } from "../play/HeroPlay";
import { TheStakes } from "../play/TheStakes";
import { BeliefSection } from "../play/BeliefSection";
import { Toolkit } from "../play/Toolkit";
import { VoicesWall } from "../play/VoicesWall";
import { ClosingMovement } from "../play/ClosingMovement";

export function DesignPlay() {
  return (
    <div className="dsgn-play">
      <a href="#hero-content" className="play-skip">
        Skip to content
      </a>
      <HeroPlay />
      <main id="main">
        <VoicesWall />
        <TheStakes />
        <BeliefSection />
        <Toolkit />
        <ClosingMovement />
      </main>
    </div>
  );
}
