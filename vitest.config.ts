import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
      'apps/web/src/sync/**/*.test.ts',
      'apps/web/src/audio/**/*.test.ts',
    ],
    environment: 'node',
  },
});
