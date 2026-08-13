// Deterministic walkthrough guidance. Pure module, no AI.
//
// This is fixed copy chosen per room type, not a checklist engine and not a
// model. Nothing here is scored, nothing is required, and nothing is recorded
// about whether the person followed it — it is a prompt to help someone film
// usefully, and treating it as more than that would turn friendly guidance into
// an implied standard the evidence was never measured against.

export interface RoomGuidance {
  title: string;
  /** One sentence, spoken plainly. */
  instruction: string;
  /** Short prompts shown while recording. */
  points: readonly string[];
}

const GUIDANCE: Record<string, RoomGuidance> = {
  kitchen: {
    title: "Kitchen walkthrough",
    instruction: "Move slowly around the room, pausing on anything worth a closer look.",
    points: ["Walls", "Ceiling", "Floor", "Sink", "Worktops", "Cupboards", "Appliances"],
  },
  bathroom: {
    title: "Bathroom walkthrough",
    instruction: "Move slowly around the room, pausing on anything worth a closer look.",
    points: ["Walls", "Ceiling", "Floor", "Bath or shower", "Sink", "Toilet", "Sealant"],
  },
  bedroom: {
    title: "Bedroom walkthrough",
    instruction: "Move slowly around the room, pausing on anything worth a closer look.",
    points: ["Walls", "Ceiling", "Floor", "Windows", "Doors", "Any furniture"],
  },
  living_room: {
    title: "Living room walkthrough",
    instruction: "Move slowly around the room, pausing on anything worth a closer look.",
    points: ["Walls", "Ceiling", "Floor", "Windows", "Doors", "Any furniture"],
  },
  hallway: {
    title: "Hallway walkthrough",
    instruction: "Move slowly along the space, pausing on anything worth a closer look.",
    points: ["Walls", "Ceiling", "Floor", "Doors", "Light fittings"],
  },
};

const FALLBACK: RoomGuidance = {
  title: "Room walkthrough",
  instruction: "Move slowly around the room, pausing on anything worth a closer look.",
  points: ["Walls", "Ceiling", "Floor", "Windows", "Doors"],
};

/**
 * Guidance for a room type, falling back to generic copy.
 *
 * Unknown types get the fallback rather than nothing: a room we have no specific
 * copy for is still a room somebody has to film.
 */
export function roomGuidance(roomType: string | null | undefined, displayName?: string): RoomGuidance {
  const key = String(roomType ?? "").toLowerCase().trim();
  const base = GUIDANCE[key] ?? FALLBACK;
  return displayName ? { ...base, title: `${displayName} walkthrough` } : base;
}
