// Project settings: everything about this project, one page, one jump row. Account things live in the avatar menu.
import { useEffect, useState } from 'react';
import { active, call, type Row } from './api.ts';
import { HowToConnect } from './agents.tsx';
import { ROLE, ShareButton } from './share.tsx';
import { Sheet } from './review.tsx';
import { Failed, PageHead, Rows, useLoad } from './shared.tsx';

export type Ident = {
  id: string; role: string; github: string | null; created_at: string; token: boolean;
  /** Agents only. access: a token of its own or a connection that covers this project (GAP-005). */
  access?: boolean; client?: string | null; connected_by?: string | null; yolo?: { on: boolean; by: string | null; at: string | null };
};
const SECTIONS = [['repo', 'Repository'], ['connect', 'Connect your AI'], ['people', 'People'], ['agents', 'Agent tokens'], ['rules', 'Rules'], ['style', 'Learned style']] as const;

export function ProjectSettings() {
  const me = active()!;
  const owner = me.role === 'owner';
  // #/project/settings?connect jumps to a section.
  useEffect(() => { document.getElementById(location.hash.split('?')[1] ?? '')?.scrollIntoView(); }, []);
  if (!owner && me.role !== 'reviewer') return <PageHead back={['#/', 'Home']} title="Project settings" lede="Only the project's owners and reviewers see its settings." />;
  return (
    <div className="settings">
      <PageHead back={['#/', 'Home']} title="Project settings" lede={`Everything about ${me.project.name}: its repository, its agents and its people.`} />
      <nav className="jump" aria-label="Sections">
        {SECTIONS.map(([id, label]) => <button key={id} className="small secondary" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })}>{label}</button>)}
      </nav>
      <Section id="repo" title="Repository"><Repository owner={owner} /></Section>
      <Section id="connect" title="Connect your AI tool"><HowToConnect project={me.project.id} /></Section>
      {owner ? <Identities /> : (
        <>
          <Section id="people" title="People"><p className="note">The project owner invites people and changes roles. You are a {me.role}.</p></Section>
      <Section id="agents" title="Agent tokens"><p className="note">The project owner sees connected agents, revokes them and sets their yolo mode.</p></Section>
        </>
      )}
      <Section id="rules" title="Rules" action={owner && <a className="button small" href="#/rule">New rule</a>}><RuleList /></Section>
      <Section id="style" title="Learned style">
        <p className="note">When you keep sending cards back for the same reason, agents learn it as a style card. Turn those on and off in Insights.</p>
        <a className="button secondary small" href="#/insights">Open Insights</a>
      </Section>
    </div>
  );
}

const Section = ({ id, title, action, children }: { id: string; title: string; action?: React.ReactNode; children: React.ReactNode }) => (
  <section id={id} aria-labelledby={`${id}-h`} className="setting">
    <div className="section-head"><h2 id={`${id}-h`}>{title}</h2>{action}</div>
    {children}
  </section>
);

function Repository({ owner }: { owner: boolean }) {
  const link = `#/link/${active()!.project.id}`;
  const [m] = useLoad(() => call<{ project: { repo: string | null; connected: boolean } }>('me'), []);
  if (!m.data) return <Failed error={m.error} />;
  const { repo, connected } = m.data.project;
  if (!repo) return <><p>Cards stay in SpecKeel until you choose a repository. Installing the GitHub app gives permission; it does not attach this project on its own.</p>{owner && <a className="button small" href={link}>Choose repository</a>}</>;
  return connected
    ? <p className="status-line"><i className="dot ok" />Cards are committed to <b>{repo}</b> on a branch, with one rolling pull request.</p>
    : <><p className="status-line"><i className="dot off" />The SpecKeel app was removed from <b>{repo}</b>, so cards are not reaching git.</p><a className="button small" href={`${link}/${repo}`}>Reinstall on GitHub</a></>;
}

/** An agent's name for people: the tool that signed in ("Claude Code"), or its id when it uses a token of its own. */
const agentName = (i: Ident) => i.client ?? i.id;

/**
 * One connected agent: which tool it is, who connected it, its yolo mode switch (MOD-016) and Revoke. Turning yolo mode on
 * asks first; turning it off does not, so stopping an agent is one tap.
 */
export function AgentRow({ i, busy, onYolo, onRevoke }: { i: Ident; busy?: boolean; onYolo: (on: boolean) => void; onRevoke: () => void }) {
  const on = !!i.yolo?.on;
  return (
    <li className="agent-row">
      <span><b>{agentName(i)}</b>{i.client && <><br /><small className="agent-id">{i.id}</small></>}<br />
        <small className="note">{i.connected_by ? `Connected by ${i.connected_by}` : 'Uses its own token'}, since {new Date(i.created_at).toLocaleDateString()}</small></span>
      <button className="quiet" onClick={onRevoke} aria-label={`Revoke ${i.id}`}>Revoke</button>
      <label className="switch">
        <input type="checkbox" role="switch" aria-label={`Yolo mode for ${i.id}`} checked={on} disabled={busy} onChange={() => onYolo(!on)} />
        <span><b>Yolo mode {on ? 'on' : 'off'}</b><br />
          <small className="note">{on
            ? `Approves and decides without you. Turned on by ${i.yolo!.by} on ${new Date(i.yolo!.at!).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`
            : 'Cannot approve, decide or send back.'}</small></span>
      </label>
    </li>
  );
}

/** Owners only (the identities op is owner-only): people, and connected agents with their yolo mode switch and revoke. */
function Identities() {
  const me = active()!;
  const [ids, reload] = useLoad(() => call<Ident[]>('identities'), []);
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState<Ident>();
  const [busy, setBusy] = useState<string>();
  const failed = (e: any) => setError(e.reason ?? e.message);
  const revoke = (i: Ident) => confirm(`Revoke ${i.id}? It stops working at once.`) && call('identity_revoke', { id: i.id }).then(reload, failed);
  const yolo = async (i: Ident, on: boolean) => {
    setBusy(i.id); setError(undefined); setAsking(undefined);
    await call('yolo', { id: i.id, on }).then(reload, failed);
    setBusy(undefined);
  };
  const list = ids.data ?? [];
  const people = list.filter((i) => i.role !== 'agent');
  const agents = list.filter((i) => i.role === 'agent' && i.access);
  return (
    <>
      <Section id="people" title="People" action={<ShareButton className="button small share-inline" />}>
        <p className="note">{people.length} {people.length === 1 ? 'person has' : 'people have'} access. Use Share to invite someone by GitHub username or email, or to change roles.</p>
        {!ids.data ? <Failed error={ids.error} /> : <ul className="rows tokens">{people.map((i) => <li key={i.id}><span><b>{i.github ?? i.id}</b> {ROLE[i.role as keyof typeof ROLE]?.label ?? i.role}</span></li>)}</ul>}
      </Section>
      <Section id="agents" title="Agent tokens">
        <p className="note">Every agent that can work in this project. Revoking one stops it at once; it can sign in again only if you approve.</p>
        <p className="note">Yolo mode lets one agent approve cards, decide choices and send cards back in this project. Rules and learned styles still wait for a person, and everything it approves is marked. It turns off by itself when the agent signs in again.</p>
        {agents.length ? <ul className="rows tokens">{agents.map((i) => <AgentRow key={i.id} i={i} busy={busy === i.id} onRevoke={() => revoke(i)} onYolo={(on) => (on ? setAsking(i) : yolo(i, false))} />)}</ul>
          : ids.data && <p className="empty">No agents connected yet.</p>}
        <Failed error={error} />
      </Section>
      {asking && (
        <Sheet label="Turn on yolo mode" onClose={() => setAsking(undefined)}>
          <p className="sheet-title">Turn on yolo mode?</p>
          <p>{yoloQuestion(agentName(asking), me.project.name)}</p>
          {asking.client && <p className="note agent-id">{asking.id}</p>}
          <div className="row">
            <button className="secondary" onClick={() => setAsking(undefined)}>Cancel</button>
            <button onClick={() => yolo(asking, true)}>Turn on</button>
          </div>
        </Sheet>
      )}
    </>
  );
}
export const yoloQuestion = (agent: string, project: string) => `${agent} will be able to approve cards and decide choices in ${project} without you. You can turn this off at any time.`;

function RuleList() {
  const [rows] = useLoad(() => call<Row[]>('find', { kind: 'RULE', limit: 200 }), []);
  if (!rows.data) return <Failed error={rows.error} />;
  return (
    <>
      <p className="note">Rules check every action. They can block it, send it for review, or just note it.</p>
      <Rows rows={rows.data} empty="No rules yet." />
    </>
  );
}
