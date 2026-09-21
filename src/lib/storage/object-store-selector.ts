import "server-only";

import { GcsObjectStore } from "./gcs-object-store";
import { ObjectStoreError, type ObjectDataClass } from "./object-store";

export const OBJECT_STORE_MODES = ["supabase", "dual-read", "gcs"] as const;
export type ObjectStoreMode = (typeof OBJECT_STORE_MODES)[number];
export type ObjectStoreProvider = "SUPABASE" | "GCS";

export const OBJECT_STORE_MODE_ENV = "ACCQUI_OBJECT_STORE_MODE";
export const OBJECT_STORE_PRODUCTION_ACK_ENV =
  "ACCQUI_OBJECT_STORE_PRODUCTION_ENABLED";

export interface ProviderTaggedStore {
  readonly provider: ObjectStoreProvider;
}

export interface ObjectStoreSelection<TStore extends ProviderTaggedStore> {
  readonly mode: ObjectStoreMode;
  /** The only store whose result may affect the caller. */
  readonly authoritative: TStore;
  /** Observation/mirroring target. Never used as an implicit fallback. */
  readonly shadow: TStore | null;
}

export interface ObjectStoreFactories<TStore extends ProviderTaggedStore> {
  readonly supabase: () => TStore;
  readonly gcs: () => TStore;
}

/**
 * Select a provider without allowing request input to influence the choice.
 *
 * Supabase is deliberately the default. Unknown modes fail closed everywhere;
 * selecting a GCS-backed path in production additionally requires an explicit
 * acknowledgement so an environment typo cannot move private bytes.
 */
export function selectObjectStores<TStore extends ProviderTaggedStore>(input: {
  readonly factories: ObjectStoreFactories<TStore>;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): ObjectStoreSelection<TStore> {
  const env = input.env ?? process.env;
  const mode = parseObjectStoreMode(env[OBJECT_STORE_MODE_ENV]);
  assertProductionActivation(mode, env);

  if (mode === "supabase") {
    return Object.freeze({
      mode,
      authoritative: assertProvider(input.factories.supabase(), "SUPABASE"),
      shadow: null,
    });
  }

  if (mode === "dual-read") {
    return Object.freeze({
      mode,
      authoritative: assertProvider(input.factories.supabase(), "SUPABASE"),
      shadow: assertProvider(input.factories.gcs(), "GCS"),
    });
  }

  return Object.freeze({
    mode,
    authoritative: assertProvider(input.factories.gcs(), "GCS"),
    shadow: null,
  });
}

/** Build the concrete GCS contract adapter from server-only configuration. */
export function createGcsObjectStoreFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GcsObjectStore {
  // Events artwork is NOT required here. It builds its own single-bucket store
  // (src/lib/events/administration/artwork.ts), and requiring its bucket in this
  // shared factory would make recruitment, property evidence and community
  // storage fail in GCS or dual-read mode for want of an Events setting.
  const artworkBucket = env.ACCQUI_GCS_EVENTS_ARTWORK_BUCKET?.trim();
  const buckets: Partial<Record<ObjectDataClass, string>> = {
    RECRUITMENT: requiredEnv(env, "ACCQUI_GCS_RECRUITMENT_BUCKET"),
    PROPERTY_EVIDENCE: requiredEnv(env, "ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET"),
    COMMUNITY_CONTENT: requiredEnv(env, "ACCQUI_GCS_COMMUNITY_CONTENT_BUCKET"),
    ...(artworkBucket ? { EVENTS_ARTWORK: artworkBucket } : {}),
  };
  return new GcsObjectStore({ buckets });
}

function parseObjectStoreMode(value: string | undefined): ObjectStoreMode {
  const candidate = value?.trim() || "supabase";
  // `shadow` is accepted as a deployment-friendly alias, but the returned
  // state remains canonical so logs and tests have one vocabulary.
  if (candidate === "shadow") return "dual-read";
  if ((OBJECT_STORE_MODES as readonly string[]).includes(candidate)) {
    return candidate as ObjectStoreMode;
  }
  throw new ObjectStoreError("STORE_UNAVAILABLE", "object store mode is invalid");
}

function assertProductionActivation(
  mode: ObjectStoreMode,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const production =
    env.NODE_ENV === "production"
    || env.ACCQUI_DEPLOYMENT_ENVIRONMENT === "production";
  if (
    production
    && mode !== "supabase"
    && env[OBJECT_STORE_PRODUCTION_ACK_ENV] !== "true"
  ) {
    throw new ObjectStoreError(
      "STORE_UNAVAILABLE",
      "non-Supabase object storage is not enabled in production",
    );
  }
}

function requiredEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new ObjectStoreError("STORE_UNAVAILABLE", "GCS object storage is not configured");
  }
  return value;
}

function assertProvider<TStore extends ProviderTaggedStore>(
  store: TStore,
  expected: ObjectStoreProvider,
): TStore {
  if (store.provider !== expected) {
    throw new ObjectStoreError("STORE_UNAVAILABLE", "object store factory returned the wrong provider");
  }
  return store;
}
