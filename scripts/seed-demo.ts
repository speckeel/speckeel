// Seeds a demo database for the UI: node scripts/seed-demo.ts [demo.db]. Prints the tokens to paste into the UI.
import { rmSync } from 'node:fs';
import { createCore, createIdentity, createProject, openDb, type Actor } from '../packages/core/src/index.ts';

const path = process.argv[2] ?? 'demo.db';
for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
const db = openDb(path);
const P = 'demo';
createProject(db, P, 'Workflow engine (demo)');
const tokens = { owner: createIdentity(db, P, 'mo', 'owner').token, agent: createIdentity(db, P, 'builder', 'agent').token };
const c = createCore(db, P);
const mo: Actor = { id: 'mo', role: 'owner', project: P };
const ag: Actor = { id: 'builder', role: 'agent', project: P };

const draft = (kind: any, title: string, summary: string, body: object, extra: object = {}) =>
  c.create(ag, { kind, title, summary, body: body as any, ...extra });
const submit = (r: { id: string; version: number }) => c.submit(ag, r.id, r.version);
const approve = (r: { id: string; version: number }) => { const s = submit(r); return c.review(mo, s.id, s.version, 'approve'); };

const run = approve(draft('TERM', 'Run', 'One execution of a workflow, from start to a final state.', {
  definition: 'A single execution of a workflow definition with its own inputs, state and history.', avoid: ['job', 'instance'], examples: ['run 8812 of nightly-import'],
}, { explain: 'Every time a workflow starts, a new run is created. Runs never share state.', tags: ['engine'] }));
approve(draft('TERM', 'Step', 'One unit of work inside a run.', { definition: 'A node of the workflow graph executed once per run.', avoid: ['task'], examples: [] }, { tags: ['engine'] }));
draft('TERM', 'Worker', 'A process that picks up steps and executes them.', { definition: 'Long-lived process polling the step queue.', avoid: [], examples: [] }, { tags: ['engine'] });

const inv = approve(draft('INV', 'A run ends exactly once', 'A run reaches a final state once and never leaves it.', {
  statement: 'Once a run is succeeded, failed or cancelled, no transition leaves that state.', breaks: 'Double billing and duplicate notifications.',
}, { tags: ['engine'] }));
submit(draft('INV', 'Steps run in order', 'A step starts only after every step it depends on has finished.', {
  statement: 'start(step) implies finished(dep) for all deps.', breaks: 'Steps read missing outputs.',
}, { tags: ['engine'] }));

const sm = approve(draft('SM', 'Run lifecycle', 'How a run moves from queued to a final state.', {
  states: ['queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled'],
  transitions: [
    { from: 'queued', to: 'running', event: 'start', effects: [] },
    { from: 'running', to: 'waiting', event: 'await input', effects: [] },
    { from: 'waiting', to: 'running', event: 'input received', effects: [] },
    { from: 'running', to: 'succeeded', event: 'all steps done', effects: ['notify'] },
    { from: 'running', to: 'failed', event: 'step failed', guard: 'no retries left', effects: ['notify'] },
    { from: 'failed', to: 'queued', event: 'retry', effects: [] },
    { from: 'queued', to: 'cancelled', event: 'cancel', effects: [] },
    { from: 'waiting', to: 'cancelled', event: 'cancel', effects: [] },
  ],
}, { explain: 'A run waits when a step needs human input. Failed runs can be retried, which queues them again.', tags: ['engine'] }));

const sc = approve(draft('SC', 'Retry after failure', 'Retrying a failed run queues it again with the same inputs.', {
  level: 'user', given: ['run 1 failed at step 3'], when: ['the user presses Retry'], then: ['run 1 is queued', 'steps 1–2 are not re-run'], effects: [],
}));
const flow = approve(draft('FLOW', 'Retry a failed run', 'What happens between pressing Retry and the run finishing.', {
  steps: [
    { actor: 'user', action: 'Opens the failed run and presses Retry' },
    { actor: 'engine', action: 'Moves the run back to queued and keeps finished steps', scenario: sc.id },
    { actor: 'worker', action: 'Picks up the first unfinished step' },
    { actor: 'engine', action: 'Marks the run succeeded when the last step is done' },
    { actor: 'user', action: 'Gets a notification' },
  ],
}, { tags: ['engine'] }));

submit(draft('DEC', 'Retry back-off', 'Pick how long the engine waits between automatic retries.', {
  question: 'How should automatic retries back off?',
  options: [
    { id: 'exp', label: 'Exponential, capped at 10 minutes', pros: ['Gentle on failing services', 'Industry default'], cons: ['Slow to recover after long outages'] },
    { id: 'fixed', label: 'Fixed 30 seconds', pros: ['Easy to reason about'], cons: ['Can hammer a struggling service'] },
    { id: 'none', label: 'No automatic retries', pros: ['Nothing surprising happens'], cons: ['Every failure needs a person'] },
  ],
  reversible: true,
}, { explain: 'Retries today happen immediately, which caused the March outage to cascade.', tags: ['engine'] }));

c.proposeChange(ag, run.id, run.version, {
  summary: 'One execution of a workflow, from queued to a final state.',
  body: { ...(run.body as object), avoid: ['job', 'instance', 'execution'] },
}, 'Name the start state and ban "execution", which the old code used for steps.', false);

submit(draft('GAP', 'No timeout on waiting runs', 'A run can wait for input forever; nothing cancels it.', {
  description: 'waiting has no exit except input or manual cancel.', evidence: ['src/engine/run.ts:212'], severity: 'medium',
}));
draft('REQ', 'Start latency', 'A queued run starts within two seconds.', { metric: 'p95 queued→running', target: 2, unit: 's', method: 'load test, 200 runs/min' });

const rule = c.create(mo, { kind: 'RULE', title: 'Invariant changes notify', summary: 'Any change to an invariant notifies the owner.', body: { when: { kind: 'INV', op: 'update' }, effect: 'notify', message: 'An invariant changed' } });
const rs = c.submit(mo, rule.id, rule.version);
c.review(mo, rs.id, rs.version, 'approve');

c.link(ag, flow.id, 'depends-on', sm.id);
c.link(ag, sc.id, 'verifies', inv.id);
c.link(ag, sm.id, 'implements', inv.id);
c.comment(mo, flow.id, 'Should the user be told which steps were skipped?');
c.log(ag, 'Backfilled engine terms from prisma/models/run.prisma');

// Spread the history over the last week so the timeline has shape.
const n = c.events({ limit: 1 })[0].id;
const backdate = (db as any).$client.prepare('update events set at = ? where project_id = ? and id = ?');
for (let id = 1; id <= n; id++) backdate.run(new Date(Date.now() - (n - id) * 3.1 * 3600e3).toISOString(), P, id);

// A second project, so the project switcher shows.
createProject(db, 'billing', 'Billing (demo)');
const billing = createIdentity(db, 'billing', 'mo', 'owner').token;

console.log(JSON.stringify({ db: path, owner: tokens.owner, agent: tokens.agent, billing_owner: billing }, null, 2));
