// Bundle the worker AND the shared Accqui AI contract into one file.
//
// The worker must not duplicate the prompt, the taxonomy, the response schema
// or the safety rules — divergent copies of a safety contract are how one side
// quietly stops enforcing it. Bundling resolves `@/…` back into the app's real
// source, so there is exactly one definition and the container carries a
// compiled snapshot of it.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const appSrc = join(here, "../../src");

await build({
  entryPoints: [join(here, "src/index.ts")],
  outfile: join(here, "dist/index.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  // Native deps stay external and are installed in the image.
  external: ["@google/genai"],
  banner: {
    js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);",
  },
  alias: { "@": appSrc },
  logLevel: "info",
});
console.log("bundled -> dist/index.js");
