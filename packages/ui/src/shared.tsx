import { useCallback, useEffect, useState } from 'react';
import { call, type Row, type Status } from './api.ts';

export const KIND_LABEL: Record<string, string> = {
  TERM: 'Terms', INV: 'Invariants', SM: 'State machines', SC: 'Scenarios', FLOW: 'Flows', REQ: 'Requirements',
  DEC: 'Decisions', CR: 'Change requests', GAP: 'Gaps', MOD: 'Modules', SKILL: 'Skills', RULE: 'Rules', WORK: 'Work',
};
const STATUS_LABEL: Record<Status, string> = {
  draft: 'Draft', 'in-review': 'In review', approved: 'Approved', superseded: 'Superseded', rejected: 'Rejected',
};

export const Chip = ({ status }: { status: Status }) => <span className={`chip ${status}`}>{STATUS_LABEL[status]}</span>;

/** Loads on mount and when deps change; `reload` re-runs it after a write. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string }>({});
  const reload = useCallback(() => fn().then((data) => set({ data }), (e) => set({ error: e.reason ?? e.message })), deps);
  useEffect(() => { reload(); }, [reload]);
  return [state, reload] as const;
}

export const useRows = () => useLoad(() => call<Row[]>('find', { limit: 2000 }), []);

export function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  return (
    <ul className="rows">
      {rows.map((r) => (
        <li key={r.id}>
          <a href={`#/r/${r.id}`}>
            <span className="row-head"><span className="rid">{r.id}</span><Chip status={r.status} /></span>
            <span className="row-title">{r.title}</span>
            {r.summary && <span className="row-summary">{r.summary}</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

export const Failed = ({ error }: { error?: string }) => error ? <p className="error" role="alert">{error}</p> : null;

const VERB: Record<string, string> = {
  create: 'drafted', update: 'edited', submit: 'sent for review', approve: 'approved', reject: 'sent back', propose: 'proposed',
  'apply-change': 'applied a change to', link: 'linked', log: 'logged', run: 'ran', comment: 'commented on', 'rule-fired': 'tripped a rule on',
  'git-push': 'pushed', 'git-pr': 'on GitHub:', 'git-ci': 'CI:', 'git-sync-failed': 'could not sync to git:', configure: 'configured the project',
  'agent-connected': 'connected an agent:', 'token-revoked': 'revoked the token of',
};
export const verb = (type: string) => VERB[type] ?? type;

export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
export const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
