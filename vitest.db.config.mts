import { defineConfig } from "vitest/config";

// Pruebas de base de datos (RLS, migraciones). Separadas de `npm test` porque
// levantan un Postgres temporal. Ver tests/db/global-setup.ts.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/db/**/*.db.test.ts"],
    globalSetup: ["tests/db/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
