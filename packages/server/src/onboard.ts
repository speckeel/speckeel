import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Refused, createCore, createIdentity, createProject, githubIdentities, type DB } from '@speckeel/core';
import { projects } from '@speckeel/core/schema';
import { findInstallation, installationApi, installUrl, projectsForRepo, restApi, type Env } from './github.ts';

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
 * an owner and a writer a reviewer. Returns the project id.
 */
export async function ensureProject(db: DB, env: Env, login: string, repo: string) {
  if (!(await findInstallation(env, repo))) throw new Refused('not-installed', `Install the SpecKeel app on ${repo} first`, 409);
  const { permission } = await (await installationApi(env, repo))('GET', `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)
    .catch((e) => (e.status === 404 ? { permission: 'none' } : Promise.reject(e)));
  if (permission !== 'admin' && permission !== 'write') throw new Refused('no-repo-access', `${login} cannot write to ${repo}`, 403);
  let id = projectsForRepo(db, repo)[0];
  if (id) {
    if (!githubIdentities(db, login).some((i) => i.project === id)) createIdentity(db, id, login, permission === 'admin' ? 'owner' : 'reviewer', undefined, login);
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

/** A per-user, per-machine agent identity, so re-running init on one machine rotates only that machine's token. */
export function mintAgent(db: DB, project: string, login: string, label: string) {
  return createIdentity(db, project, `agent-${slug(`${login}-${label}`)}`, 'agent');
}

/** Repos the user can write to, via their OAuth token (no scope: public repos; others can be typed in). */
export async function userRepos(token: string) {
  const all = await restApi(token)('GET', '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member');
  return (all as any[]).filter((r) => r.permissions?.admin || r.permissions?.push).map((r) => ({ repo: r.full_name as string, private: !!r.private }));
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
const CODE = 'BCDFGHJKLMNPQRSTVWXZ';
export function newCliLink(repo: string, label: string): CliLink {
  for (const [k, v] of cliLinks) if (v.until < Date.now()) cliLinks.delete(k);
  const code = [...randomBytes(8)].map((b) => CODE[b % CODE.length]).join('').replace(/^(.{4})/, '$1-');
  const link = { id: randomBytes(9).toString('base64url'), secret: randomBytes(24).toString('base64url'), code, repo, label, until: Date.now() + 15 * 60e3 };
  cliLinks.set(link.id, link);
  return link;
}
