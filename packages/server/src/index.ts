import { Hono } from 'hono';
import { z } from 'zod';
import { serve } from '@hono/node-server';
import { OPS, Refused, authenticate, createCore, openDb, type Actor, type DB } from '@speckeel/core';

/** One process, many projects: the bearer token picks the identity, and the identity picks the project. */
export function createApp(db: DB) {
  const app = new Hono<{ Variables: { actor: Actor } }>();

  app.onError((err, c) => {
    if (err instanceof Refused) return c.json({ error: { rule: err.rule, reason: err.message } }, err.status as 400);
    if (err instanceof z.ZodError) return c.json({ error: { rule: 'invalid-input', reason: z.prettifyError(err) } }, 400);
    console.error(err);
    return c.json({ error: { rule: 'internal', reason: 'Internal error' } }, 500);
  });

  app.get('/health', (c) => c.json({ ok: true }));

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
