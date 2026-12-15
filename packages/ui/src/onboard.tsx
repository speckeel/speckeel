import { useEffect, useState } from 'react';
import { loadSession, session, use, web } from './api.ts';
import { track } from './track.ts';
import { HowToConnect, clearConnectReturn, connectReturn } from './agents.tsx';
import { Failed, PageHead, useLoad } from './shared.tsx';

type Status = { repo: string; installed: boolean; installUrl: string; project: string | null; code?: string; label?: string };
type Repo = { repo: string; private: boolean; installed?: boolean };
const REPO = /^[\w.-]+\/[\w.-]+$/;

const SignIn = ({ why }: { why: string }) => (
  <>
    <h1>Sign in</h1>
    <p className="lede">{why}</p>
    <p><a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub</a></p>
  </>
);

/**
 * New project: pick a repo, install the app on it if needed, then create (or join) its project.
 * With `link`, the same steps attach a repo to that existing project instead (#/link/<project>[/<owner>/<repo>]).
 */
export function NewProject({ repo, link }: { repo?: string; link?: string }) {
  const [typed, setTyped] = useState('');
  const q = typed.trim();
  const [found, setFound] = useState<{ q: string; data?: Repo[]; error?: string; pending: boolean }>({ q: '', pending: !!session.login });
  useEffect(() => {
    if (!session.login) return;
    let alive = true;
    const handle = setTimeout(() => {
      setFound((s) => ({ ...s, pending: true }));
      web<Repo[]>('GET', '/github/repos' + (q ? `?q=${encodeURIComponent(q)}` : '')).then(
        (data) => { if (alive) setFound({ q, data, pending: false }); },
        (e) => { if (alive) setFound({ q, error: e.reason ?? e.message, pending: false }); },
      );
    }, q ? 300 : 0);
    return () => { alive = false; clearTimeout(handle); };
  }, [q]);
  if (!session.login) return <SignIn why="Sign in to connect a GitHub repository to SpecKeel." />;
  const base = link ? `#/link/${link}` : '#/new';
  if (repo) return link
    ? <Connect statusPath={`/projects/${link}/repo/${repo}/status`} connectPath={`/projects/${link}/repo`} body={{ repo }} linking />
    : <Connect statusPath={`/github/repos/${repo}/status`} connectPath={`/github/repos/${repo}/project`} />;
  const needle = q.toLowerCase();
  const waiting = found.pending || found.q !== q;
  const list = (found.data ?? []).filter((r) => r.repo.toLowerCase().includes(needle));
  const typedRepo = REPO.test(q) ? q : '';
  const onlyInstalled = (found.data ?? []).filter((r) => r.installed);
  return (
    <>
      {link
        ? <PageHead back={['#/project/settings', 'Project settings']} title="Choose a repository" lede="Installing the SpecKeel app only gives it permission on a repository. Choosing one here is what saves this project's cards there, on a branch, as one pull request. Cards you already have stay as they are." />
        : <PageHead back={['#/projects', 'Projects']} title="New project" lede="Pick a repository you can write to. SpecKeel saves its cards there on a branch and opens one pull request." />}
      {link && onlyInstalled.length === 1 && !needle && <p><a className="button" href={`${base}/${onlyInstalled[0].repo}`}>Save cards to {onlyInstalled[0].repo}</a></p>}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (typedRepo) location.hash = `${base}/${typedRepo}`; }}>
        <label>Find a repository<input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="name or owner/name…" autoComplete="off" spellCheck={false} /></label>
      </form>
      <Failed error={found.error} />
      {!!list.length && (
        <ul className="rows tokens">
          {list.map((r) => <li key={r.repo}><a href={`${base}/${r.repo}`}>{r.repo}{r.installed && <small> app installed</small>}{r.private && <small> private</small>}</a></li>)}
        </ul>
      )}
      {!!needle && !list.length && (
        <p className="empty">{waiting ? 'Searching…' : typedRepo ? <a href={`${base}/${typedRepo}`}>Use {typedRepo}</a> : 'Nothing matches. Type the repository as owner/name.'}</p>
      )}
    </>
  );
}

/** Approve a `speckeel init` run from a terminal: same steps as a new project, then the terminal receives an agent token. */
export function CliApprove({ id }: { id: string }) {
  if (!session.login) return <SignIn why="Sign in to connect your terminal to SpecKeel." />;
  return <Connect statusPath={`/cli/links/${id}`} connectPath={`/cli/links/${id}/approve`} cli />;
}

function Connect({ statusPath, connectPath, cli, body, linking }: { statusPath: string; connectPath: string; cli?: boolean; body?: object; linking?: boolean }) {
  const [status] = useLoad(() => web<Status>('GET', statusPath), [statusPath]);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [typedCode, setTypedCode] = useState('');
  const s = status.data;
  if (!s) return <Failed error={status.error} />;
  const connect = async () => {
    try {
      const payload = cli ? { ...body, code: typedCode.trim().toUpperCase() } : body;
      setDone((await web<{ project: string }>('POST', connectPath, payload)).project);
      track(cli ? 'terminal-connected' : linking ? 'repo-linked' : 'project-created');
    } catch (e: any) { setError(e.reason ?? e.message); }
  };
  if (done && linking) return (
    <>
      <h1>Saving to {s.repo}</h1>
      <p className="lede">This project now saves its cards there. After the next change, a pull request named “SpecKeel records” appears in that repository.</p>
      <p><a className="button" href="#/" onClick={() => setTimeout(() => location.reload())}>Back to the project</a></p>
    </>
  );
  if (done) {
    const back = !cli && connectReturn();
    return (
      <>
        <h1>{cli ? 'Terminal connected' : 'Project ready'}</h1>
        {cli
          ? <p className="lede">Your terminal now has an agent token for <b>{done}</b>. You can close this tab.</p>
          : <p className="lede">Project <b>{done}</b> is linked to {s.repo}.</p>}
        {back
          ? <p><button onClick={() => { clearConnectReturn(); loadSession().then(() => { location.hash = back; }); }}>Continue connecting your agent</button></p>
          : <p><a className="button" href="#/" onClick={() => { use(`gh:${done}`); setTimeout(() => location.reload()); }}>Open {done}</a></p>}
        {!cli && <HowToConnect project={done} />}
      </>
    );
  }
  return (
    <>
      <h1>{s.repo}</h1>
      {cli && <p className="lede">A terminal{s.label ? ` on ${s.label}` : ''} asks to connect. Type the code it shows, so you confirm you are approving that terminal.</p>}
      {!s.installed ? (
        <>
          <p className="lede">The SpecKeel app is not installed on this repository yet. GitHub brings you back here afterwards.</p>
          <p><a className="button" href={s.installUrl}>Install on GitHub</a></p>
        </>
      ) : (
        <>
          <p className="lede">{linking ? 'The app already has permission here. Saving chooses this repository as where the project’s cards go. It does not import or replace the cards you already have.' : s.project ? `You are in project ${s.project}.` : 'The app is installed. Create the project for this repository.'}</p>
          {cli && (
            <label>Code from the terminal
              <input value={typedCode} onChange={(e) => setTypedCode(e.target.value)} autoComplete="off" spellCheck={false} placeholder="XXXX-XXXX" aria-label="Code from the terminal" />
            </label>
          )}
          <button onClick={connect} disabled={cli && typedCode.trim().length < 4}>{linking ? 'Save cards here' : cli ? 'Connect terminal' : s.project ? 'Continue' : 'Create project'}</button>
        </>
      )}
      <Failed error={error} />
    </>
  );
}

/** #/join/<code>: the invitee's first screen. Who invited them to what and what they will do, then one tap in. */
export function Join({ code }: { code: string }) {
  const [info] = useLoad(() => web<{ project: string; name: string; role: string; invited_by: string; email: string | null }>('GET', `/join/${code}`), [code]);
  const [error, setError] = useState<string>();
  if (!info.data) return <div className="welcome"><h1>Invite</h1><Failed error={info.error} /></div>;
  const { project, name, role, invited_by, email } = info.data;
  const as = { reader: 'read', reviewer: 'review', owner: 'co-own' }[role] ?? 'join';
  const wrongAccount = !!(email && session.login && session.login !== email);
  const join = () => web('POST', `/join/${code}`).then(() => loadSession()).then(() => {
    track('invite-accepted', { role });
    use(`gh:${project}`);
    location.hash = role === 'reader' ? '#/' : '#/review'; // the tour opens first for anyone who has not seen it
    location.reload();
  }, (e) => setError(e.reason ?? e.message));
  const canJoin = !wrongAccount && (session.login || email);
  return (
    <div className="welcome">
      <img src="/assets/brand/logo-320.webp" alt="" width="112" height="112" />
      <h1>{invited_by} invited you to {as} {name}</h1>
      <p className="lede">{role === 'reader'
        ? 'You can read the approved spec of this app and see how its parts fit together.'
        : 'AI agents write down how this app works as short cards. You approve each one, or send it back with a reason. One swipe each.'}</p>
      {wrongAccount
        ? <p className="error" role="alert">This invite was sent to {email}. Sign out, then open the link again.</p>
        : canJoin
          ? <button onClick={join}>{session.login ? `Join as ${session.login}` : 'Accept invite'}</button>
          : <a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub to accept</a>}
      {!session.login && email && <p className="note">No account needed: this signs you in as {email}.</p>}
      <Failed error={error} />
    </div>
  );
}
