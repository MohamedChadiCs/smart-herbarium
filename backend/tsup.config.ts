import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts', 'src/database/migrate.ts', 'src/database/seed.ts'],
  format: ['esm'],
  target: 'node20',
  clean: true,
  noExternal: ['@herbarium/shared'],
});
