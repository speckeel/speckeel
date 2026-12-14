import { OPS, callOp } from '@speckeel/core/ops';

export type Status = 'draft' | 'in-review' | 'approved' | 'superseded' | 'rejected';
export type Row = { id: string; kind: string; title: string; summary: string; status: Status; version: number; tags: string[] };
export type Rec = Row & {
  explain: string; body: Record<string, any>; scope: string; source: string; created_by: string; updated_by: string;
  approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string;
  links: { from: string; rel: string; to: string }[];
};
export type Ev = {
  id: number; at: string; actor: string; type: string; record_id: string | null;
  from_version: number | null; to_version: number | null; reason: string; data: any;
};
export type Me = { id: string; role: 'owner' | 'reviewer' | 'agent' | 'reader'; project: { id: string; name: string } };
export type Saved = Me & { token: string };

// Tokens live in localStorage until phase 4 adds real login. One token = one identity in one project.
const KEY = 'speckeel.tokens';
const ACTIVE = 'speckeel.active';
export const saved = (): Saved[] => JSON.parse(localStorage.getItem(KEY) ?? '[]');
export const active = (): Saved | undefined => saved().find((s) => s.token === localStorage.getItem(ACTIVE)) ?? saved()[0];
export const use = (token: string) => localStorage.setItem(ACTIVE, token);
export const forget = (token: string) => localStorage.setItem(KEY, JSON.stringify(saved().filter((s) => s.token !== token)));

export async function addToken(token: string) {
  const me = await call<Me>('me', {}, token);
  localStorage.setItem(KEY, JSON.stringify([...saved().filter((s) => s.token !== token), { ...me, token }]));
  use(token);
  return me;
}

export function call<T>(op: string, input: Record<string, unknown> = {}, token = active()?.token ?? ''): Promise<T> {
  const def = OPS.find((o) => o.name === op)!;
  return callOp(def, input, { url: location.origin, token }) as Promise<T>;
}
