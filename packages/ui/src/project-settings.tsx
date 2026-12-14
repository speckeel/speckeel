// Project settings: everything about this project, one page, one jump row. Account things live in the avatar menu.
import { useState } from 'react';
import { active, call, type Row } from './api.ts';
import { HowToConnect } from './agents.tsx';
import { Failed, PageHead, Rows, useLoad } from './shared.tsx';

type Ident = { id: string; role: string; github: string | null; created_at: string; token: boolean };
const SECTIONS = [['repo', 'Repository'], ['connect', 'Connect an agent'], ['people', 'People'], ['agents', 'Agent tokens'], ['rules', 'Rules'], ['style', 'Learned style']] as const;

export function ProjectSettings() {
  const me = active()!;
  const owner = me.role === 'owner';
  if (!owner && me.role !== 'reviewer') return <PageHead back={['#/', 'Home']} title="Project settings" lede="Only the project's owners and reviewers see its settings." />;
  return (
    <div className="settings">
      <PageHead back={['#/', 'Home']} title="Project settings" lede={`Everything about ${me.project.name}: its repository, its agents and its people.`} />
      <nav className="jump" aria-label="Sections">
        {SECTIONS.map(([id, label]) => <button key={id} className="small secondary" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })}>{label}</button>)}
      </nav>
      <Section id="repo" title="Repository"><Repository owner={owner} /></Section>
      <Section id="connect" title="Connect an agent"><HowToConnect project={me.project.id} /></Section>
      {owner ? <Identities /> : (
        <>
          <Section id="people" title="People"><p className="note">The project owner adds people and changes roles. You are a {me.role}.</p></Section>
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
  if (!repo) return <><p>No repository linked yet, so cards stay in SpecKeel only.</p>{owner && <a className="button small" href={link}>Link a repository</a>}</>;
  return connected
    ? <p className="status-line"><i className="dot ok" />Cards are committed to <b>{repo}</b> on a branch, with one rolling pull request.</p>
    : <><p className="status-line"><i className="dot off" />The SpecKeel app was removed from <b>{repo}</b>, so cards are not reaching git.</p><a className="button small" href={`${link}/${repo}`}>Reinstall on GitHub</a></>;
}

/** Owners only (the identities op is owner-only): people, and connected agents with revoke. */
function Identities() {
  const me = active()!;
  const [ids, reload] = useLoad(() => call<Ident[]>('identities'), []);
  const [error, setError] = useState<string>();
  const [login, setLogin] = useState('');
  const [role, setRole] = useState('reviewer');
  const revoke = (i: Ident) => confirm(`Remove ${i.id}? Their access stops at once.`) && call('identity_revoke', { id: i.id }).then(reload, (e) => setError(e.reason ?? e.message));
  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    const l = login.trim().replace(/^@/, '').toLowerCase();
    call('identity_add', { id: l, role, github: l }).then(() => { setLogin(''); reload(); }, (err) => setError(err.reason ?? err.message));
  };
  const list = ids.data ?? [];
  const people = list.filter((i) => i.role !== 'agent' && i.token);
  const agents = list.filter((i) => i.role === 'agent' && i.token);
  const row = (i: Ident, verb: string) => (
    <li key={i.id}>
      <span><b>{i.github ?? i.id}</b> {i.role}<br /><small className="note">since {new Date(i.created_at).toLocaleDateString()}</small></span>
      {i.id !== me.id && <button className="quiet" onClick={() => revoke(i)}>{verb}</button>}
    </li>
  );
  return (
    <>
      <Section id="people" title="People">
        <p className="note">Reviewers approve cards; readers only look. They sign in with GitHub.</p>
        {!ids.data ? <Failed error={ids.error} /> : <ul className="rows tokens">{people.map((i) => row(i, 'Remove'))}</ul>}
        <form className="invite" onSubmit={invite}>
          <label>GitHub login<input name="login" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="octocat…" required autoComplete="off" spellCheck={false} /></label>
          <label>Role<select value={role} onChange={(e) => setRole(e.target.value)}><option value="reviewer">Reviewer</option><option value="reader">Reader</option><option value="owner">Owner</option></select></label>
          <button className="secondary">Add person</button>
        </form>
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
