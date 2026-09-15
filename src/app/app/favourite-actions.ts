"use server";

import { favouriteInput, favouriteErrorMessage } from "@/lib/rewards/favourites";
import { RewardsGatewayError, setMemberFavourite } from "@/lib/rewards/gateway";

export async function saveFavourite(input: unknown) {
  const parsed = favouriteInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "This place cannot be saved." };
  try {
    const result = await setMemberFavourite(parsed.data);
    return { ok: true as const, ...result };
  } catch (error) {
    return { ok: false as const, message: favouriteErrorMessage(error instanceof RewardsGatewayError ? error.status : undefined) };
  }
}
