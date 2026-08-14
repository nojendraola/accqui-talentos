import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  {
    // ── THE AI PROVIDER BOUNDARY ────────────────────────────────────────────
    // Domain code must never import a model SDK. The V1 talent product
    // (`src/lib/ai/review.ts`) imports the Anthropic SDK straight into domain
    // code and builds provider-specific types there; this layer exists so the
    // property domain does not repeat it. Only `ai/providers/` may.
    files: ["src/lib/property/**/*.ts", "src/app/property/**/*.ts"],
    ignores: ["src/lib/property/ai/providers/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: [
            "@google/genai",
            "@google-cloud/vertexai",
            "@google-cloud/aiplatform",
            "@anthropic-ai/sdk",
            "@anthropic-ai/vertex-sdk",
          ],
          message: "Model SDKs may only be imported from src/lib/property/ai/providers/.",
        }],
      }],
      // `no-restricted-imports` only sees STATIC imports. Measured: a dynamic
      // `await import("@google/genai")` in domain code passed it silently — so
      // the boundary had a bypass that looked exactly like the thing it forbids.
      // The provider itself loads the SDK dynamically (to keep it out of the
      // resolver's import graph), which is precisely why this hole mattered.
      "no-restricted-syntax": ["error", {
        selector:
          "ImportExpression > Literal[value=/^(@google\\u002Fgenai|@google-cloud\\u002F(vertexai|aiplatform)|@anthropic-ai\\u002F(sdk|vertex-sdk))$/]",
        message: "Model SDKs may only be imported from src/lib/property/ai/providers/.",
      }],
    },
  },

  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
