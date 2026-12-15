import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `pnpm dev` proxies the API to a running `speckeel serve` on 4545.
const api = 'http://localhost:4545';
export default defineConfig({
  plugins: [react()],
  // Two pages: the app, and the public read-only spec that shared links open.
  build: { outDir: 'dist', emptyOutDir: true, rollupOptions: { input: { main: 'index.html', view: 'view.html' } } },
  server: { proxy: Object.fromEntries(['/me', '/records', '/events', '/links', '/runs', '/briefing', '/auth', '/project', '/identities', '/github', '/cli', '/share-links', '/public'].map((p) => [p, api])) },
});
