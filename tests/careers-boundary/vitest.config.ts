// Offline mocked Careers/admin boundaries. No hosted Auth, RLS or query evidence.
import { defineConfig } from "vitest/config";
import base from "../../vitest.config";

export default defineConfig({ ...base, test: { ...base.test, include: ["tests/careers-boundary/**/*.test.ts"] } });
