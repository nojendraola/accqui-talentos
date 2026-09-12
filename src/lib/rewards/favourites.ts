import { z } from "zod";

// No member ID is accepted: ownership comes exclusively from the signed session.
export const favouriteInput = z.object({
  partnerId: z.uuid(),
  favourite: z.boolean(),
}).strict();

export const favouriteState = z.object({ favourites: z.array(z.uuid()) });

export function favouriteErrorMessage(status?: number): string {
  if (status === 401) return "Please sign in again to save places.";
  if (status === 403) return "Saving places is not available for this account yet.";
  if (status === 404) return "This place is no longer available. Refresh discovery.";
  return "We could not confirm your saved places. Please try again.";
}
