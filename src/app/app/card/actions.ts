"use server";

import { NativeWalletError, nativeWalletTransport, type NativeWalletLink } from "@/lib/rewards/native-wallet-transport";

export type NativeWalletState = { status: "idle" } | { status: "failed"; message: string } | { status: "ready"; link: NativeWalletLink };

export async function requestNativeWalletLink(_previous: NativeWalletState, form: FormData): Promise<NativeWalletState> {
  // Previous state is browser input, never authority or a source of URLs. Ignore
  // framework action metadata, but reject all additional business/body fields.
  const fields = [...form.keys()].filter((key) => !key.startsWith("$ACTION_"));
  const platform = form.get("platform");
  if (fields.length !== 1 || fields[0] !== "platform" || (platform !== "apple" && platform !== "google")) {
    return { status: "failed", message: "Choose Apple Wallet or Google Wallet to request a link." };
  }
  try {
    return { status: "ready", link: await nativeWalletTransport.createAddLink(platform) };
  } catch (error) {
    const code = error instanceof NativeWalletError ? error.code : "unavailable";
    return { status: "failed", message: code === "disabled" ? "Native wallet passes are not open yet."
      : code === "authentication" ? "Your session could not be verified. Sign in again before requesting a wallet link."
      : code === "origin" ? "This request could not be verified. Reload this page before trying again."
      : "A wallet link could not be confirmed. Issuance may be unavailable; no pass has been confirmed. Try again only if you want to request another link." };
  }
}
