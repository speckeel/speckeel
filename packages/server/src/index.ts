import { Hono } from 'hono';
import { z } from 'zod';
import { serve } from '@hono/node-server';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, Refused, authenticate, createCore, openDb, type Actor, type DB } from '@speckeel/core';

const UI_DIST = fileURLToPath(new URL('../../ui/dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

/** One process, many projects: the bearer token picks the identity, and the identity picks the project. */
export function createApp(db: DB, ui = UI_DIST) {
  const app = new Hono<{ Variables: { actor: Actor } }>();

  app.onError((err, c) => {
    if (err instanceof Refused) return c.json({ error: { rule: err.rule, reason: err.message } }, err.status as 400);
    if (err instanceof z.ZodError) return c.json({ error: { rule: 'invalid-input', reason: z.prettifyError(err) } }, 400);
    console.error(err);
    return c.json({ error: { rule: 'internal', reason: 'Internal error' } }, 500);
  });

  app.get('/health', (c) => c.json({ ok: true }));

  // The web UI (built by `pnpm build`): hash-routed, so only the index and hashed assets are served, without a token.
  const file = (rel: string) => {
    const path = normalize(join(ui, rel));
    if (!path.startsWith(normalize(ui)) || !existsSync(path)) return null;
    return new Response(readFileSync(path), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } });
  };
  app.get('/', (c) => file('index.html') ?? c.text('UI not built: run `pnpm build`', 404));
  app.get('/assets/*', (c) => file(c.req.path) ?? c.notFound());
  app.get('/favicon.ico', (c) => file('favicon.ico') ?? c.notFound());

  app.use('*', async (c, next) => {
    const actor = authenticate(db, c.req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
    if (!actor) return c.json({ error: { rule: 'unauthenticated', reason: 'Send a valid bearer token' } }, 401);
    c.set('actor', actor);
    await next();
  });

  for (const op of OPS) {
    app.on(op.method, op.path, async (c) => {
      const raw = { ...(op.method === 'GET' ? c.req.query() : (await c.req.json().catch(() => ({})) as object)), ...c.req.param() };
      const actor = c.get('actor');
      return c.json(await op.run(createCore(db, actor.project), actor, op.input.parse(raw)) as object);
    });
  }
  return app;
}

export function startServer(dbPath: string, port: number) {
  const server = serve({ fetch: createApp(openDb(dbPath)).fetch, port });
  console.error(`SpecKeel listening on http://localhost:${port} (db ${dbPath})`);
  return server;
}
