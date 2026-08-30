"use client";

// Accqui's original expressive homepage, focused on the three live journeys.
// Move-In and Letters appear here as playful previews only; their standalone
// product surfaces remain dormant.

import { HeroPlay } from "../play/HeroPlay";
import { TheStakes } from "../play/TheStakes";
import { BeliefSection } from "../play/BeliefSection";
import { MoveInStudio } from "../play/MoveInStudio";
import { LettersLab } from "../play/LettersLab";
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
        <MoveInStudio />
        <LettersLab />
        <Toolkit />
        <ClosingMovement />
      </main>
    </div>
  );
}
