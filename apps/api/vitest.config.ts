import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Cada archivo crea su propia base de datos temporal en el Postgres de pruebas
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
