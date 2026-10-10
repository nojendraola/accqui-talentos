import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('../../../../', import.meta.url)),
  test: {
    include: ['src/lib/rewards/credit-model/*.test.ts', 'src/components/rewards/credit-model/*.test.tsx'],
    environment: 'node',
  },
  resolve: { alias: { '@': fileURLToPath(new URL('../../../', import.meta.url)) } },
});
