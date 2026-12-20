import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Cada archivo crea su propia base de datos temporal en el MySQL / MariaDB de pruebas
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
