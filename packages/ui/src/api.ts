import { OPS, callOp } from '@speckeel/core/ops';
import { track } from './track.ts';

export type Status = 'draft' | 'in-review' | 'approved' | 'rejected';
export type Row = { id: string; kind: string; title: string; summary: string; status: Status; version: number; tags: string[]; wording?: Pick<WordingReq, 'id' | 'type' | 'state'>[]; details_needed?: boolean; build?: Build };
export type Rec = Row & {
  explain: string; body: Record<string, any>; scope: string; source: string; created_by: string; updated_by: string;
  glossary: { term: string; explanation: string }[];
  diagram?: string;
  wording_requests?: WordingReq[];
  approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string;
  links: { from: string; rel: string; to: string; property?: string }[];
  build?: Build;
  approval?: Approval;
};
/** Who approved an approved card, from the event saved then. yolo: an agent did, with yolo mode on (TERM-059). */
export type Approval = {
  by: string; at: string; reason: string; yolo?: true; own_work?: true;
  decision?: { chosen: string; proposed_by: string | null; accepted_by: string; reason: string | null };
};
/** A wording request on a card (TERM-053): asked by a person, answered by a rewrite that keeps the meaning. */
export type WordingReq = {
  id: number; record_id: string; type: 'shorter' | 'clearer' | 'diagram' | 'example' | 'complete' | 'other'; note: string; asked_by: string; asked_at: string;
  card_version: number; state: 'open' | 'answered' | 'done' | 'declined' | 'cancelled' | 'outdated'; cr_id: string | null; answered_version: number | null;
};
/** How far the code is with an approved behaviour card (TERM-055). */
export type Build = {
  state: 'not-started' | 'in-progress' | 'built' | 'needs-update'; card_version?: number;
  proof?: { commit?: string; pr?: string; run?: number }; confirmed?: boolean; note?: string; by?: string; at?: string;
};
export type Ev = {
  id: number; at: string; actor: string; type: string; record_id: string | null;
  from_version: number | null; to_version: number | null; reason: string; data: any;
};
export type Me = { id: string; role: 'owner' | 'reviewer' | 'agent' | 'reader'; project: { id: string; name: string; repo?: string | null; connected?: boolean }; pending?: number };
export type Saved = Me & { token: string };

// Two ways in: GitHub sign-in (a session cookie; its identities are loaded once at start) and pasted tokens in localStorage.
// One entry = one identity in one project. A session entry's token is `gh:<project>`: no secret, just the project to send.
const KEY = 'speckeel.tokens';
const ACTIVE = 'speckeel.active';
export type Session = { login: string | null; github: boolean; email?: boolean; identities: { project: string; id: string; role: Me['role']; name: string; repo: string | null; connected: boolean; pending: number }[] };
export let session: Session = { login: null, github: false, identities: [] };
export async function loadSession() {
  session = await fetch('/auth/session').then((r) => r.json()).catch(() => session);
}
/** Session-only server routes (onboarding), outside the op list. */
export async function web<T>(method: string, path: string, body?: object): Promise<T> {
  const res = await fetch(path, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await res.json().catch(() => ({}));
  // GitHub's user token lasts 8 hours, our session 30 days: a quick round trip to GitHub renews it, back to this screen.
  if (data.error?.rule === 'github-signin-expired') location.href = `/auth/github?next=${encodeURIComponent('/app' + location.hash)}`;
  if (!res.ok) throw Object.assign(new Error(data.error?.reason ?? `Request failed (${res.status})`), data.error);
  return data;
}
export const signOut = () => { track('sign-out'); return fetch('/auth/logout', { method: 'POST' }).then(() => location.reload()); };
const sessionEntries = (): Saved[] => session.identities.map((i) => ({ id: i.id, role: i.role, token: `gh:${i.project}`, pending: i.pending, project: { id: i.project, name: i.name, repo: i.repo, connected: i.connected } }));
export const saved = (): Saved[] => [...sessionEntries(), ...JSON.parse(localStorage.getItem(KEY) ?? '[]')];
export const active = (): Saved | undefined => saved().find((s) => s.token === localStorage.getItem(ACTIVE)) ?? saved()[0];
/** True once this browser picked a project; until then a signed-in user with several lands on Projects. */
export const chosen = () => !!localStorage.getItem(ACTIVE);
export const use = (token: string) => localStorage.setItem(ACTIVE, token);
export const forget = (token: string) => localStorage.setItem(KEY, JSON.stringify(saved().filter((s) => !s.token.startsWith('gh:') && s.token !== token)));

export async function addToken(token: string) {
  const me = await call<Me>('me', {}, token);
  const pasted = saved().filter((s) => !s.token.startsWith('gh:') && s.token !== token);
  localStorage.setItem(KEY, JSON.stringify([...pasted, { ...me, token }]));
  use(token);
  return me;
}

export function call<T>(op: string, input: Record<string, unknown> = {}, token = active()?.token ?? ''): Promise<T> {
  const def = OPS.find((o) => o.name === op)!;
  const conn = token.startsWith('gh:') ? { url: location.origin, token: '', project: token.slice(3) } : { url: location.origin, token };
  return callOp(def, input, conn) as Promise<T>;
}
