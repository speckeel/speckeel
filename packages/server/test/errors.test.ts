import { describe, it, expect } from 'vitest';
import { createIdentity, createProject, openDb } from '@speckeel/core';
import { events } from '@speckeel/core/schema';
import { sql } from 'drizzle-orm';
import { createApp } from '../src/index.ts';

// Live 500 on 2026-12-17 during a review send: an unexpected error says nothing was saved and leaves its cause on the timeline.
describe('unexpected server errors', () => {
  it('answer in plain words and are logged on the project timeline', async () => {
    const db = openDb();
    const app = createApp(db);
    createProject(db, 'p');
    const owner = createIdentity(db, 'p', 'owner', 'owner').token;
    const agent = createIdentity(db, 'p', 'agent', 'agent').token;
    const call = (token: string, path: string, body: object) =>
      app.request(path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await (await call(agent, '/records', { kind: 'DEC', title: 'Pick', summary: 'Pick one.', body: { question: 'Which?', options: [{ id: 'a', label: 'A', pros: [], cons: [] }, { id: 'b', label: 'B', pros: [], cons: [] }], reversible: true } })).json();
    const s = await (await call(agent, `/records/${d.id}/submit`, { version: d.version })).json();
    db.run(sql`DROP TABLE proposals`); // something the code did not expect
    const res = await call(owner, `/records/${s.id}/review`, { version: s.version, decision: 'approve', option: 'a' });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.rule).toBe('internal');
    expect(body.error.reason).toMatch(/nothing was saved/);
    const logged = db.select().from(events).all().filter((e) => e.type === 'server-error');
    expect(logged).toHaveLength(1);
    expect(logged[0].reason).toMatch(new RegExp(`^POST /records/${s.id}/review: .*proposals`));
  });
});
