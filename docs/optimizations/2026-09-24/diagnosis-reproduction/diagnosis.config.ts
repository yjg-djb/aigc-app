import base from "../../../../apps/mobile/tests/navigation-lifecycle.config.ts";
import { defineConfig } from "vitest/config";
export default defineConfig({ ...base, test: { ...base.test, include: ["docs/optimizations/2026-09-24/diagnosis-reproduction/*.test.tsx"], exclude: [] } });
