import type { BrowserIdentityMode } from "@/lib/auth/browser-identity-mode";

export interface IdentityPlatformBrowserPublicConfig {
  /** Firebase/Identity Platform Web API keys identify a project; they are not secrets. */
  apiKey: string;
  tenantId: string;
  googleClientId: string | null;
  /**
   * The main site behind Firebase Hosting signs in through server actions:
   * the server calls Identity Platform and sets the one `__session` cookie.
   * The browser then needs no API key; apiKey is empty.
   */
  serverSignIn?: boolean;
}

export interface BrowserIdentityBootstrap {
  mode: BrowserIdentityMode;
  identityPlatform: IdentityPlatformBrowserPublicConfig | null;
}
