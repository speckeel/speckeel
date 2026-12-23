import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Refused, createCore, createIdentity, createProject, githubIdentities, type DB } from '@speckeel/core';
import { projects } from '@speckeel/core/schema';
import { findInstallation, installationApi, installUrl, projectsForRepo, restApi, type Api, type Env } from './github.ts';

const REPO = /^[\w.-]+\/[\w.-]+$/;
export const validRepo = (r: unknown): r is string => typeof r === 'string' && REPO.test(r);
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';

/** The repo's GitHub App status for a signed-in user: installed?, where to install, and their project for it if any. */
export async function repoStatus(db: DB, env: Env, login: string, repo: string, state = repo) {
  const installed = (await findInstallation(env, repo)) !== null;
  const mine = new Set(githubIdentities(db, login).map((i) => i.project));
  return { repo, installed, installUrl: installUrl(env, state), project: projectsForRepo(db, repo).find((p) => mine.has(p)) ?? null };
}

/**
 * Find or create the project for a repo, as a GitHub user. Needs the app installed on the repo and the user to have write access
 * there (asked of GitHub with the installation's token). A creator becomes owner; joining an existing project makes a repo admin
 * an owner and a writer a reviewer. Joining the home project (SPECKEEL_PROJECT) never grants owner: those owners are server
 * admins. Returns the project id.
 */
export async function ensureProject(db: DB, env: Env, login: string, repo: string) {
  const permission = await repoAccess(env, login, repo);
  let id = projectsForRepo(db, repo)[0];
  if (id) {
    if (!githubIdentities(db, login).some((i) => i.project === id)) {
      const home = process.env.SPECKEEL_PROJECT;
      const role = permission === 'admin' && id !== home ? 'owner' : 'reviewer';
      createIdentity(db, id, login, role, undefined, login);
    }
    db.update(projects).set({ connected: true }).where(eq(projects.id, id)).run();
    return id;
  }
  const taken = (p: string) => !!db.select().from(projects).where(eq(projects.id, p)).get();
  const [owner, name] = repo.split('/');
  id = [slug(name), slug(`${owner}-${name}`)].find((p) => !taken(p)) ?? `${slug(`${owner}-${name}`)}-${randomBytes(2).toString('hex')}`;
  createProject(db, id, name);
  db.update(projects).set({ repo }).where(eq(projects.id, id)).run();
  createIdentity(db, id, login, 'owner', undefined, login);
  return id;
}

/** The app must be installed on the repo and the user able to write there; returns their permission (admin or write). */
async function repoAccess(env: Env, login: string, repo: string) {
  if (!(await findInstallation(env, repo))) throw new Refused('not-installed', `The SpecKeel app isn't installed on ${repo} yet. Install it, then try again.`, 409);
  const { permission } = await (await installationApi(env, repo))('GET', `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)
    .catch((e) => (e.status === 404 ? { permission: 'none' } : Promise.reject(e)));
  if (permission !== 'admin' && permission !== 'write') throw new Refused('no-repo-access', `${login} can't write to ${repo}. Ask its owner for write access.`, 403);
  return permission as 'admin' | 'write';
}

/** Link an existing project (e.g. one made with a token) to a repo: owner only, app installed, repo not held by another project. */
export async function linkRepo(db: DB, env: Env, login: string, project: string, repo: string) {
  if (githubIdentities(db, login).find((i) => i.project === project)?.role !== 'owner') throw new Refused('owner-only', 'Only the project owner links a repository', 403);
  const other = projectsForRepo(db, repo).find((p) => p !== project);
  if (other) throw new Refused('repo-taken', `${repo} is already linked to project ${other}. Open that project instead, or unlink it there first.`, 409);
  await repoAccess(env, login, repo);
  db.update(projects).set({ repo, connected: true }).where(eq(projects.id, project)).run();
  createCore(db, project).external(login, 'configure', `Linked to ${repo}`, { repo });
  return { project, repo };
}

/** A per-user, per-machine agent identity, so re-running init on one machine rotates only that machine's token. */
export function mintAgent(db: DB, project: string, login: string, label: string) {
  return createIdentity(db, project, `agent-${slug(`${login}-${label}`)}`, 'agent', undefined, undefined, login);
}

export type ListedRepo = { repo: string; private: boolean; installed: boolean };

/**
 * Repos to pick from. With no query: the first page (recent writable repos, plus repos the app is installed on).
 * With a query: keep paging installed repos, because GitHub lists them by name and a late name (workflow-engine)
 * is missing from the first 100. The sign-in token has no repo scope, so `/user/repos` hides other private repos.
 */
export async function userRepos(token: string, q = ''): Promise<ListedRepo[]> {
  const api = restApi(token);
  const query = q.trim().toLowerCase();
  const installed = await installationRepos(api, query);
  const writable = query ? await searchedRepos(api, query) : await recentWritable(api);
  const out: ListedRepo[] = [];
  const add = (repo: string, priv: boolean, inst: boolean) => {
    const row = out.find((r) => r.repo.toLowerCase() === repo.toLowerCase());
    if (row) { row.installed ||= inst; return; }
    out.push({ repo, private: priv, installed: inst });
  };
  for (const r of installed) add(r.full_name, !!r.private, true);
  for (const r of writable) add(r.full_name, !!r.private, false);
  return out;
}

const tolerate = (e: { status?: number }) => (e.status === 401 ? Promise.reject(e) : null);

async function recentWritable(api: Api) {
  const all = await api('GET', '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member');
  return (all as any[]).filter((r) => r.permissions?.admin || r.permissions?.push);
}

/** Repos this user can open through the SpecKeel app. A non-401 failure just means the token cannot list installations. */
async function installationRepos(api: Api, q = '') {
  const page = await api('GET', '/user/installations?per_page=100').catch(tolerate);
  const repos: { full_name: string; private?: boolean }[] = [];
  const want = q.trim().toLowerCase();
  for (const i of page?.installations ?? []) {
    // ponytail: a search reads up to 10 pages (1000 repos) per installation. Raise it if one org installs the app on more.
    for (let n = 1; n <= (want ? 10 : 1); n++) {
      const r = await api('GET', `/user/installations/${i.id}/repositories?per_page=100&page=${n}`).catch(tolerate);
      const batch: { full_name: string; private?: boolean }[] = r?.repositories ?? [];
      repos.push(...(want ? batch.filter((repo) => repo.full_name.toLowerCase().includes(want)) : batch));
      if (batch.length < 100) break;
    }
  }
  return repos;
}

/** Name search for repos the token can already see. A hyphen is a minus in GitHub search, so the name is quoted. */
async function searchedRepos(api: Api, q: string) {
  const name = (q.split('/').pop() ?? q).replace(/"/g, '');
  if (name.length < 2) return (await recentWritable(api)).filter((r) => r.full_name.toLowerCase().includes(q));
  const data = await api('GET', `/search/repositories?per_page=30&q=${encodeURIComponent(`"${name}" in:name`)}`).catch(tolerate);
  return ((data?.items ?? []) as any[]).filter((r) => String(r.full_name ?? '').toLowerCase().includes(q) && (r.permissions?.admin || r.permissions?.push));
}

/** installation / installation_repositories webhooks: mark projects disconnected or connected again, on their timelines. */
export function installationChange(db: DB, name: string | undefined, p: any) {
  const set = (repos: { full_name: string }[] | undefined, connected: boolean) => {
    for (const r of repos ?? []) for (const id of projectsForRepo(db, r.full_name)) {
      db.update(projects).set({ connected }).where(eq(projects.id, id)).run();
      createCore(db, id).external(`github:${p.sender?.login ?? 'unknown'}`, connected ? 'git-connected' : 'git-disconnected',
        connected ? `SpecKeel app connected to ${r.full_name}` : `SpecKeel app removed from ${r.full_name}; reinstall it to keep syncing`, null);
    }
  };
  if (name === 'installation' && ['created', 'unsuspend'].includes(p.action)) set(p.repositories, true);
  if (name === 'installation' && ['deleted', 'suspend'].includes(p.action)) set(p.repositories, false);
  if (name === 'installation_repositories') { set(p.repositories_added, true); set(p.repositories_removed, false); }
}

/**
 * CLI sign-in without pasting tokens: init opens a link request; the user approves it in the browser (signed in with GitHub),
 * which finds or creates the project and mints an agent token; init polls and receives the token once.
 */
export type CliLink = { id: string; secret: string; code: string; repo: string; label: string; until: number; token?: string; project?: string };
// ponytail: in memory, so a server restart drops pending links (init just retries); a table if links must survive deploys.
export const cliLinks = new Map<string, CliLink>();
const CLI_CAP = 200;
const CODE = 'BCDFGHJKLMNPQRSTVWXZ';
export function newCliLink(repo: string, label: string): CliLink {
  for (const [k, v] of cliLinks) if (v.until < Date.now()) cliLinks.delete(k);
  if (cliLinks.size >= CLI_CAP) throw new Refused('slow-down', 'Too many terminal sign-in requests in flight. Try again in a few minutes.', 503);
  const code = [...randomBytes(8)].map((b) => CODE[b % CODE.length]).join('').replace(/^(.{4})/, '$1-');
  const link = { id: randomBytes(9).toString('base64url'), secret: randomBytes(24).toString('base64url'), code, repo, label, until: Date.now() + 15 * 60e3 };
  cliLinks.set(link.id, link);
  return link;
}
