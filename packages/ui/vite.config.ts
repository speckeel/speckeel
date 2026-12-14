import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `pnpm dev` proxies the API to a running `speckeel serve` on 4545.
const api = 'http://localhost:4545';
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: { proxy: Object.fromEntries(['/me', '/records', '/events', '/links', '/runs', '/briefing', '/auth', '/project', '/identities', '/github', '/cli'].map((p) => [p, api])) },
});
