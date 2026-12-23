import { useCallback, useEffect, useState } from 'react';
import { call, type Row, type Status } from './api.ts';
import { KindTag } from './kinds.tsx';
const STATUS_LABEL: Record<Status, string> = {
  draft: 'Draft', 'in-review': 'In review', approved: 'Approved', rejected: 'Rejected',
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
            <span className="row-head"><KindTag kind={r.kind} id={r.id} /><Chip status={r.status} /></span>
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
  create: 'drafted', update: 'edited', submit: 'sent for review', approve: 'approved', reject: 'sent back', withdraw: 'withdrew', propose: 'proposed',
  'apply-change': 'applied a change to', reopen: 'reopened', link: 'linked', log: 'logged', run: 'ran', comment: 'commented on', 'rule-fired': 'tripped a rule on', build: 'set the build status of', 'wording-request': 'asked the agent to reword', 'wording-cancel': 'cancelled a wording request on', 'wording-done': 'accepted the new wording of', 'wording-retry': 'asked the agent to try the wording again on', 'wording-decline': 'kept the old wording of', 'wording-renew': 'renewed a wording request on', 'conflict-decided': 'decided the conflict', 'conflict-dismissed': 'dismissed the conflict', 'conflict-resolved': 'resolved the conflict', assign: 'asked someone to propose on', 'assignment-cancel': 'cancelled an ask on', proposal: 'proposed an option on', 'proposal-revise': 'revised a proposal on', 'proposal-withdraw': 'withdrew a proposal on', reply: 'replied on', 'reply-edit': 'edited a reply on', refused: 'was refused on',
  'git-push': 'pushed', 'git-pr': 'on GitHub:', 'git-ci': 'CI:', 'git-sync-failed': 'could not sync to git:', 'server-error': 'hit a server error:', configure: 'configured the project',
  'yolo-on': 'turned on yolo mode for', 'yolo-off': 'turned off yolo mode for',
  'agent-connected': 'connected an agent:', 'token-revoked': 'revoked the token of',
};
export const verb = (type: string) => VERB[type] ?? type;

/** INV-049: marks what an agent approved, decided or sent back in yolo mode. Read from the saved event or approval, never from the switch. */
export const yoloMark = (x?: { yolo?: boolean; own_work?: boolean } | null) => (x?.yolo ? ` (yolo mode${x.own_work ? ', own work' : ''})` : '');

export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
export const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const Chevron = () => <svg className="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;

/** Every page opens the same way: an up link on sub-pages, the title, one line on what it is for, and its one primary action. */
export function PageHead({ title, lede, action, back }: { title: React.ReactNode; lede?: React.ReactNode; action?: React.ReactNode; back?: [href: string, label: string] }) {
  return (
    <div className="page-head">
      {back && <a className="back" href={back[0]}><Chevron />{back[1]}</a>}
      <div className="section-head"><h1>{title}</h1>{action}</div>
      {lede && <p className="lede">{lede}</p>}
    </div>
  );
}
