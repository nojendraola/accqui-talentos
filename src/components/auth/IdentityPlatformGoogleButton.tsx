"use client";

import { useEffect, useRef } from "react";

const GOOGLE_IDENTITY_SCRIPT = "https://accounts.google.com/gsi/client";
const SCRIPT_ID = "accqui-google-identity-services";

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleIdentityApi {
  accounts: {
    id: {
      initialize(options: {
        client_id: string;
        callback(response: GoogleCredentialResponse): void;
        auto_select?: boolean;
        cancel_on_tap_outside?: boolean;
        context?: "signin" | "signup" | "use";
      }): void;
      renderButton(
        parent: HTMLElement,
        options: {
          type: "standard";
          theme: "outline";
          size: "large";
          text: "continue_with";
          shape: "rectangular";
          logo_alignment: "left";
          width: number;
        },
      ): void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityApi;
  }
}

let googleScriptPromise: Promise<void> | null = null;

function loadGoogleIdentityServices(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("browser required"));
  if (window.google?.accounts.id) return Promise.resolve();
  if (googleScriptPromise) return googleScriptPromise;

  googleScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");
    const onLoad = () => (window.google?.accounts.id ? resolve() : reject(new Error("unavailable")));
    const onError = () => reject(new Error("unavailable"));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      script.id = SCRIPT_ID;
      script.src = GOOGLE_IDENTITY_SCRIPT;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  }).catch((error) => {
    googleScriptPromise = null;
    throw error;
  });

  return googleScriptPromise;
}

export function IdentityPlatformGoogleButton({
  clientId,
  disabled,
  onCredential,
  onUnavailable,
}: {
  clientId: string;
  disabled: boolean;
  onCredential(credential: string): void;
  onUnavailable(): void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const credentialHandler = useRef(onCredential);
  const unavailableHandler = useRef(onUnavailable);

  useEffect(() => {
    credentialHandler.current = onCredential;
    unavailableHandler.current = onUnavailable;
  }, [onCredential, onUnavailable]);

  useEffect(() => {
    let cancelled = false;
    void loadGoogleIdentityServices()
      .then(() => {
        if (cancelled || !containerRef.current || !window.google) return;
        containerRef.current.replaceChildren();
        window.google.accounts.id.initialize({
          client_id: clientId,
          auto_select: false,
          cancel_on_tap_outside: true,
          context: "signin",
          callback(response) {
            if (typeof response.credential === "string") {
              credentialHandler.current(response.credential);
            } else {
              unavailableHandler.current();
            }
          },
        });
        window.google.accounts.id.renderButton(containerRef.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "continue_with",
          shape: "rectangular",
          logo_alignment: "left",
          width: Math.min(400, containerRef.current.clientWidth || 320),
        });
      })
      .catch(() => {
        if (!cancelled) unavailableHandler.current();
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  return (
    <div
      ref={containerRef}
      aria-label="Continue with Google"
      aria-disabled={disabled}
      style={{
        width: "100%",
        minHeight: 44,
        marginBottom: "var(--space-4)",
        display: "flex",
        justifyContent: "center",
        pointerEvents: disabled ? "none" : "auto",
        opacity: disabled ? 0.6 : 1,
      }}
    />
  );
}
