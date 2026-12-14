// Project settings: everything about this project, one page, one jump row. Account things live in the avatar menu.
import { useEffect, useState } from 'react';
import { active, call, type Row } from './api.ts';
import { HowToConnect } from './agents.tsx';
import { ROLE, ShareButton } from './share.tsx';
import { Failed, PageHead, Rows, useLoad } from './shared.tsx';

type Ident = { id: string; role: string; github: string | null; created_at: string; token: boolean };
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
      <Section id="agents" title="Agent tokens"><p className="note">The project owner sees and revokes agent tokens.</p></Section>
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

/** Owners only (the identities op is owner-only): people, and connected agents with revoke. */
function Identities() {
  const me = active()!;
  const [ids, reload] = useLoad(() => call<Ident[]>('identities'), []);
  const [error, setError] = useState<string>();
  const revoke = (i: Ident) => confirm(`Revoke ${i.id}? It stops working at once.`) && call('identity_revoke', { id: i.id }).then(reload, (e) => setError(e.reason ?? e.message));
  const list = ids.data ?? [];
  const people = list.filter((i) => i.role !== 'agent');
  const agents = list.filter((i) => i.role === 'agent' && i.token);
  const row = (i: Ident, verb: string) => (
    <li key={i.id}>
      <span><b>{i.github ?? i.id}</b> {i.role}<br /><small className="note">since {new Date(i.created_at).toLocaleDateString()}</small></span>
      {i.id !== me.id && <button className="quiet" onClick={() => revoke(i)}>{verb}</button>}
    </li>
  );
  return (
    <>
      <Section id="people" title="People" action={<ShareButton className="button small share-inline" />}>
        <p className="note">{people.length} {people.length === 1 ? 'person has' : 'people have'} access. Use Share to invite someone by GitHub username or email, or to change roles.</p>
        {!ids.data ? <Failed error={ids.error} /> : <ul className="rows tokens">{people.map((i) => <li key={i.id}><span><b>{i.github ?? i.id}</b> {ROLE[i.role as keyof typeof ROLE]?.label ?? i.role}</span></li>)}</ul>}
      </Section>
      <Section id="agents" title="Agent tokens">
        <p className="note">Each connected agent has its own token. Revoking one stops it at once; it can sign in again only if you approve.</p>
        {agents.length ? <ul className="rows tokens">{agents.map((i) => row(i, 'Revoke'))}</ul> : ids.data && <p className="empty">No agents connected yet.</p>}
      </Section>
      <Failed error={error} />
    </>
  );
}

function RuleList() {
  const [rows] = useLoad(() => call<Row[]>('find', { kind: 'RULE', limit: 200 }), []);
  if (!rows.data) return <Failed error={rows.error} />;
  return (
    <>
      <p className="note">Rules check every action. They can block it, send it for review, or just note it.</p>
      <Rows rows={rows.data.filter((r) => r.status !== 'superseded')} empty="No rules yet." />
    </>
  );
}
