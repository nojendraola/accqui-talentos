// Mocked web boundary tests only. Not live Auth, Cloud SQL, or RLS verification.
import { defineConfig } from "vitest/config";
import base from "./vitest.config";
export default defineConfig({ ...base, test: { ...base.test, include: ["tests/rewards-boundary/**/*.test.ts"] } });
