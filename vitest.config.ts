import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'src/core/settings.ts',
        'src/core/paths.ts',
        'src/core/types.ts',
        'src/core/text.ts',
        'src/core/slug.ts',
        'src/features/markdown-sanitize.ts',
        'src/features/markdown-chunk.ts',
        'src/features/virtual-layout.ts',
        'src/features/search-query.ts',
      ],
      thresholds: { lines: 75, functions: 75, statements: 75, branches: 75 },
    },
  },
});
