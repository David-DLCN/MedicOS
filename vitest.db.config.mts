import { defineConfig } from "vitest/config";

// Pruebas de base de datos (RLS, migraciones). Separadas de `npm test` porque
// levantan un Postgres temporal. Ver tests/db/global-setup.ts.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/db/**/*.db.test.ts"],
    globalSetup: ["tests/db/global-setup.ts"],
    // Los archivos comparten una sola base y algunos toman candados exclusivos
    // (alter table, grant, drop/create policy): en paralelo dan deadlock.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
