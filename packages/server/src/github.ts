import { createHash, createHmac, createSign, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { createCore, exportFiles, EXPORT_DIRS, RECORDS_BRANCH, type DB } from '@speckeel/core';
import { events, projects } from '@speckeel/core/schema';

export type Env = Record<string, string | undefined>;
/** One GitHub REST call; throws an Error with .status when GitHub answers with an error. */
export type Api = (method: string, path: string, body?: unknown) => Promise<any>;

const PREFIX = '.speckeel/export/';
const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export function restApi(token: string): Api {
  return async (method, path, body) => {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'speckeel', 'x-github-api-version': '2022-11-28' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json();
    if (!res.ok) throw Object.assign(new Error(`GitHub ${method} ${path}: ${res.status} ${data?.message ?? ''}`), { status: res.status, github: true });
    return data;
  };
}

/** GitHub App JWT (RS256), valid ten minutes, back-dated a minute for clock drift. */
export function appJwt(appId: string, privateKey: string, nowSec = Math.floor(Date.now() / 1000)) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: nowSec - 60, exp: nowSec + 540, iss: appId }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey.replace(/\\n/g, '\n'));
  return `${head}.${body}.${b64url(sig)}`;
}

const appApi = (env: Env) => restApi(appJwt(env.GITHUB_APP_ID!, env.GITHUB_APP_PRIVATE_KEY!));

/** The app's installation id on `repo`, or null when the app is not installed there. */
export async function findInstallation(env: Env, repo: string): Promise<number | null> {
  return appApi(env)('GET', `/repos/${repo}/installation`).then((i) => i.id, (e) => (e.status === 404 ? null : Promise.reject(e)));
}

/** Where a user installs the app on a repo; GitHub sends `state` back to the Setup URL (/github/installed). */
export const installUrl = (env: Env, state: string) =>
  `https://github.com/apps/${env.GITHUB_APP_SLUG ?? 'speckeel-sync'}/installations/new?state=${encodeURIComponent(state)}`;

const tokens = new Map<string, { token: string; until: number }>();
/** An installation token for the app's installation on `repo`, cached until five minutes before it expires. */
export async function installationApi(env: Env, repo: string): Promise<Api> {
  const hit = tokens.get(repo);
  if (hit && hit.until > Date.now()) return restApi(hit.token);
  const app = appApi(env);
  const { id } = await app('GET', `/repos/${repo}/installation`);
  const { token, expires_at } = await app('POST', `/app/installations/${id}/access_tokens`);
  tokens.set(repo, { token, until: Date.parse(expires_at) - 5 * 60e3 });
  return restApi(token);
}

/** Git's blob id for a text, so unchanged files are not sent again. */
const blobSha = (text: string) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');

/** "approve INV-012, SC-044; create TERM-003": the record events since the last sync, grouped by type. */
export function commitMessage(evs: { type: string; record_id: string | null }[]) {
  const groups = new Map<string, Set<string>>();
  for (const e of evs) if (e.record_id && !e.type.startsWith('git-')) (groups.get(e.type) ?? groups.set(e.type, new Set()).get(e.type)!).add(e.record_id);
  const full = [...groups].map(([t, ids]) => `${t} ${[...ids].join(', ')}`).join('; ') || 'update export';
  return full.length <= 72 ? full : `${full.slice(0, 69)}...\n\n${full}`;
}

/**
 * Commits one project's export to its repo and branch (creating the branch from the default branch if missing), then opens
 * the rolling PR unless the branch is the default branch. Records are never read back from git. Returns null when nothing changed.
 */
export async function syncProject(db: DB, project: string, api: Api) {
  const p = db.select().from(projects).where(eq(projects.id, project)).get();
  // Disconnected, missing, or a branch that is not under speckeel/: never write. The records branch must also differ
  // from the repo default so a mis-set branch cannot land on main without a pull request.
  if (!p?.repo || !p.connected || !RECORDS_BRANCH.test(p.branch)) return null;
  const files = exportFiles(db, project);
  const last = db.select({ id: events.id }).from(events).where(eq(events.project_id, project)).orderBy(desc(events.id)).limit(1).get()?.id ?? 0;
  const { default_branch: base } = await api('GET', `/repos/${p.repo}`);
  if (p.branch === base) return null;
  const ref = (b: string) => api('GET', `/repos/${p.repo}/git/ref/heads/${b}`).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
  let head: string | undefined = (await ref(p.branch))?.object.sha;
  if (!head) {
    head = (await ref(base)).object.sha as string;
    await api('POST', `/repos/${p.repo}/git/refs`, { ref: `refs/heads/${p.branch}`, sha: head });
  }
  const commit = await api('GET', `/repos/${p.repo}/git/commits/${head}`);
  // ponytail: one recursive tree read; GitHub truncates past ~100k entries, fine for an export folder in a normal repo.
  const tree = await api('GET', `/repos/${p.repo}/git/trees/${commit.tree.sha}?recursive=1`);
  const existing = new Map<string, string>(tree.tree.filter((t: any) => t.type === 'blob' && t.path.startsWith(PREFIX))
    .map((t: any) => [t.path.slice(PREFIX.length), t.sha]));
  const entries: object[] = [];
  for (const [rel, text] of files) if (existing.get(rel) !== blobSha(text)) entries.push({ path: PREFIX + rel, mode: '100644', type: 'blob', content: text });
  for (const rel of existing.keys())
    if (!files.has(rel) && EXPORT_DIRS.includes(rel.split('/')[0])) entries.push({ path: PREFIX + rel, mode: '100644', type: 'blob', sha: null });

  let sha: string | null = null;
  const message = commitMessage(db.select().from(events).where(and(eq(events.project_id, project), gt(events.id, p.synced_event))).orderBy(events.id).all());
  if (entries.length) {
    const t = await api('POST', `/repos/${p.repo}/git/trees`, { base_tree: commit.tree.sha, tree: entries });
    sha = (await api('POST', `/repos/${p.repo}/git/commits`, { message, tree: t.sha, parents: [head] })).sha;
    await api('PATCH', `/repos/${p.repo}/git/refs/heads/${p.branch}`, { sha });
  }
  if (p.branch !== base) {
    const open = await api('GET', `/repos/${p.repo}/pulls?state=open&head=${encodeURIComponent(`${p.repo.split('/')[0]}:${p.branch}`)}`);
    if (!open.length) await api('POST', `/repos/${p.repo}/pulls`, {
      title: 'SpecKeel records', head: p.branch, base,
      body: 'Rolling export of this project\'s SpecKeel records. The server keeps committing here; merge whenever. Edits to `.speckeel/export/` in git are not read back.',
    });
  }
  db.update(projects).set({ synced_event: last }).where(eq(projects.id, project)).run();
  return sha ? { sha, message, files: entries.length } : null;
}

/**
 * Batches writes per project: the first write starts a timer and the export is committed when it fires; an approval commits at once.
 * Runs for one project never overlap. A failure is logged on the project's timeline.
 */
export function createSync(db: DB, env: Env, delayMs = 3 * 60e3, apiFor: (repo: string) => Promise<Api> = (r) => installationApi(env, r)) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<unknown>>();
  const enabled = !!(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY);
  const run = (project: string) => {
    clearTimeout(timers.get(project));
    timers.delete(project);
    const next = (running.get(project) ?? Promise.resolve()).then(async () => {
      const repo = db.select().from(projects).where(eq(projects.id, project)).get()?.repo;
      if (repo) return syncProject(db, project, await apiFor(repo));
    }).catch((e) => {
      console.error(`git sync ${project}:`, e.message);
      createCore(db, project).external('speckeel', 'git-sync-failed', e.message, null);
    });
    running.set(project, next);
    return next;
  };
  return {
    run,
    touch(project: string, now = false): void {
      if (!enabled) return;
      if (now) return void run(project);
      if (!timers.has(project)) timers.set(project, setTimeout(() => run(project), delayMs).unref());
    },
  };
}
export type Sync = ReturnType<typeof createSync>;

export function verifySignature(secret: string | undefined, body: string, header: string | undefined) {
  if (!secret || !header) return false;
  const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`);
  const got = Buffer.from(header);
  return want.length === got.length && timingSafeEqual(want, got);
}

const firstLine = (s = '') => s.split('\n')[0].slice(0, 120);

/** A webhook delivery as a timeline event, or null for deliveries the timeline does not show. */
export function webhookEvent(name: string | undefined, p: any): { type: string; reason: string; data: object } | null {
  const branch = (ref = '') => ref.replace(/^refs\/heads\//, '');
  if (name === 'push' && p.commits?.length)
    return {
      type: 'git-push', reason: `${p.commits.length} commit${p.commits.length > 1 ? 's' : ''} to ${branch(p.ref)}: ${firstLine(p.head_commit?.message)}`,
      data: { ref: p.ref, sha: p.after, url: p.compare, commits: p.commits.slice(0, 20).map((c: any) => ({ sha: c.id, message: firstLine(c.message) })) },
    };
  if (name === 'pull_request' && ['opened', 'closed', 'reopened'].includes(p.action)) {
    const what = p.action === 'closed' && p.pull_request.merged ? 'merged' : p.action;
    return { type: 'git-pr', reason: `PR #${p.number} ${what}: ${firstLine(p.pull_request.title)}`, data: { number: p.number, action: what, url: p.pull_request.html_url } };
  }
  if (name === 'workflow_run' && p.action === 'completed') {
    const r = p.workflow_run;
    return { type: 'git-ci', reason: `${r.name} ${r.conclusion} on ${r.head_branch}`, data: { conclusion: r.conclusion, sha: r.head_sha, url: r.html_url } };
  }
  // GitHub Actions suites are covered by workflow_run; other check apps report here.
  if (name === 'check_suite' && p.action === 'completed' && p.check_suite.app?.slug !== 'github-actions') {
    const s = p.check_suite;
    return { type: 'git-ci', reason: `${s.app?.name ?? 'checks'} ${s.conclusion} on ${s.head_branch}`, data: { conclusion: s.conclusion, sha: s.head_sha } };
  }
  return null;
}

/** Projects synced to a repo, by its owner/name (case-insensitive). */
export const projectsForRepo = (db: DB, fullName: string) =>
  db.select({ id: projects.id }).from(projects).where(sql`lower(${projects.repo}) = ${fullName.toLowerCase()}`).all().map((r) => r.id);
