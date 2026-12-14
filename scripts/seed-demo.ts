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

// The review deck: at least two cards in review for each main kind, plus one already sent back.
submit(draft('TERM', 'Retry', 'Starting a failed run again from its first unfinished step.', {
  definition: 'Re-queues a failed run; finished steps keep their outputs.', avoid: ['rerun', 'restart'], examples: ['POST /runs/8812/retry'],
}, { tags: ['engine'] }));
submit(draft('TERM', 'Workflow', 'The saved recipe a run follows.', {
  definition: 'A versioned graph of steps with inputs and triggers.', avoid: ['pipeline', 'job'], examples: ['nightly-import v14'],
}, { tags: ['engine'] }));
submit(draft('INV', 'Finished steps are never re-run', 'A retry never repeats a step that already succeeded.', {
  statement: 'A succeeded step keeps its output for the life of the run.', condition: 'the workflow version is unchanged', breaks: 'Emails and payments happen twice.',
}, { tags: ['engine'] }));
submit(draft('SC', 'Cancel a waiting run', 'Cancelling a run that waits for input ends it for good.', {
  level: 'user', given: ['run 7 waits for approval'], when: ['the user presses Cancel'], then: ['run 7 is cancelled', 'the approver is told it is no longer needed'], effects: ['notify'],
}, { tags: ['engine'] }));
submit(draft('SC', 'Worker crashes mid-step', 'A step whose worker dies is picked up by another worker.', {
  level: 'engine', given: ['step 2 of run 9 is running on worker A'], when: ['worker A stops sending heartbeats for 30 s'], then: ['step 2 is queued again', 'worker B runs it'], effects: [],
}));
submit(draft('SM', 'Step lifecycle', 'How one step moves from waiting to done.', {
  states: ['pending', 'running', 'done', 'failed'],
  transitions: [
    { from: 'pending', to: 'running', event: 'worker picks it up', effects: [] },
    { from: 'running', to: 'done', event: 'output saved', effects: [] },
    { from: 'running', to: 'failed', event: 'error', effects: ['notify'] },
    { from: 'failed', to: 'pending', event: 'retry', effects: [] },
  ],
}, { tags: ['engine'] }));
submit(draft('FLOW', 'Approve a waiting run', 'How a person unblocks a run that waits for them.', {
  steps: [
    { actor: 'engine', action: 'Pauses the run and asks the approver' },
    { actor: 'user', action: 'Opens the request and approves it' },
    { actor: 'engine', action: 'Moves the run back to running' },
  ],
}));
submit(draft('DEC', 'Who can cancel a run', 'Pick who is allowed to cancel someone else\'s run.', {
  question: 'Who may cancel a run they did not start?',
  options: [
    { id: 'owner', label: 'Only the workflow owner', pros: ['Clear responsibility'], cons: ['Blocked when the owner is away'] },
    { id: 'team', label: 'Anyone on the team', pros: ['Fast in an incident'], cons: ['Easy to cancel by mistake'] },
  ],
  reversible: true,
}));
submit(draft('GAP', 'Retries ignore the workflow version', 'A retry runs the newest workflow, not the one the run started with.', {
  description: 'retry() loads the latest definition instead of the pinned one.', evidence: ['src/engine/retry.ts:48', 'issue #212'], severity: 'high',
}, { tags: ['engine'] }));
submit(draft('REQ', 'Retry latency', 'A retried run is queued within one second.', { metric: 'p95 retry→queued', target: 1, unit: 's', method: 'synthetic retries every minute' }));
submit(draft('REQ', 'Concurrent runs', 'The engine handles 500 runs at once.', { metric: 'concurrent running runs', target: 500, method: 'load test' }));
submit(draft('MOD', 'Scheduler', 'Decides which queued step runs next and on which worker.', {
  boundary: 'Owns the step queue and worker leases; never touches step outputs.', owns: [sm.id, 'step queue'], interfaces: ['lease(step) for workers', 'enqueue(run) for the API'],
}));
submit(draft('MOD', 'Notifier', 'Sends emails and chat messages about runs.', {
  boundary: 'Turns run events into messages; has no say in run state.', owns: ['templates'], interfaces: ['on(run event)'],
}));
const vague = submit(draft('GAP', 'Things are slow sometimes', 'Some runs feel slow.', { description: 'Slow.', evidence: [], severity: 'low' }));
c.review(mo, vague.id, vague.version, 'reject', 'Which runs, and how slow?', undefined, ['Too vague']);

// More connections for the map: a task naming the cards it touches, and a part that owns the retry flow.
submit(draft('WORK', 'Add a timeout to waiting runs', 'Cancel runs that wait for input longer than a day.', {
  task: 'Add a 24 h timeout to the waiting state and cancel the run when it expires.', assignee: 'builder', records: [sm.id, inv.id, sc.id],
}));
submit(draft('MOD', 'Retry handler', 'Re-queues failed runs and keeps finished steps.', {
  boundary: 'Owns retry; reads run state, never writes step outputs.', owns: [flow.id, sc.id], interfaces: ['retry(run) for the API'],
}, { tags: ['engine'] }));

// A reviewer with a habit: most send-backs ask to split cards, so SpecKeel learns a "Project style" card.
const combos = ['Retry, cancel and notify', 'Start and pause a run', 'Queue and lease a step', 'Fail and retry a step', 'Approve and resume',
  'Timeout and cancel', 'Notify owner and approver', 'Pin version and retry', 'Crash and recover a worker', 'Create and schedule a run',
  'Pause and resume all runs', 'Archive and delete runs', 'Import and validate a workflow', 'Lease and heartbeat', 'Cancel and refund'];
combos.forEach((title, i) => {
  const d = submit(draft('SC', title, `What happens when ${title.toLowerCase()} happen together.`, {
    level: 'engine', given: ['a running workflow'], when: title.split(/, | and /).map((x) => `the user asks to ${x.toLowerCase()}`), then: ['each step is handled'], effects: [],
  }));
  c.review(mo, d.id, d.version, 'reject', '', undefined, i % 5 === 4 ? ['Split this up', 'Missing a case'] : ['Split this up']);
});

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
