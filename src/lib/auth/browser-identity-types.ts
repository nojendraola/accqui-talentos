import type { BrowserIdentityMode } from "@/lib/auth/browser-identity-mode";

export interface IdentityPlatformBrowserPublicConfig {
  /** Firebase/Identity Platform Web API keys identify a project; they are not secrets. */
  apiKey: string;
  tenantId: string;
  googleClientId: string | null;
}

export interface BrowserIdentityBootstrap {
  mode: BrowserIdentityMode;
  identityPlatform: IdentityPlatformBrowserPublicConfig | null;
}
