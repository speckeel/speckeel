import { useState } from 'react';
import { loadSession, session, use, web } from './api.ts';
import { HowToConnect, clearConnectReturn, connectReturn } from './agents.tsx';
import { Failed, PageHead, useLoad } from './shared.tsx';

type Status = { repo: string; installed: boolean; installUrl: string; project: string | null; code?: string; label?: string };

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
  const [repos] = useLoad(() => (session.login ? web<{ repo: string; private: boolean }[]>('GET', '/github/repos') : Promise.resolve([])), []);
  if (!session.login) return <SignIn why="Sign in to connect a GitHub repository to SpecKeel." />;
  const base = link ? `#/link/${link}` : '#/new';
  if (repo) return link
    ? <Connect statusPath={`/projects/${link}/repo/${repo}/status`} connectPath={`/projects/${link}/repo`} body={{ repo }} linking />
    : <Connect statusPath={`/github/repos/${repo}/status`} connectPath={`/github/repos/${repo}/project`} />;
  return (
    <>
      {link
        ? <PageHead back={['#/project/settings', 'Project settings']} title="Link a repository" lede="Pick the GitHub repository this project's specs belong to. SpecKeel saves its cards there on a branch and opens one pull request you merge when you like." />
        : <PageHead back={['#/projects', 'Projects']} title="New project" lede="Pick a repository you can write to. SpecKeel commits its cards there on a branch and opens one rolling pull request." />}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); location.hash = `${base}/${typed.trim()}`; }}>
        <label>Repository<input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="owner/name…" autoComplete="off" pattern="[\w.\-]+/[\w.\-]+" required spellCheck={false} /></label>
        <button type="submit">Next</button>
      </form>
      <Failed error={repos.error} />
      {!!repos.data?.length && (
        <ul className="rows tokens">
          {repos.data.map((r) => <li key={r.repo}><a href={`${base}/${r.repo}`}>{r.repo}</a>{r.private && <small> private</small>}</li>)}
        </ul>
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
  const s = status.data;
  if (!s) return <Failed error={status.error} />;
  const connect = async () => {
    try { setDone((await web<{ project: string }>('POST', connectPath, body)).project); } catch (e: any) { setError(e.reason ?? e.message); }
  };
  if (done && linking) return (
    <>
      <h1>Linked</h1>
      <p className="lede">This project now saves its cards to <b>{s.repo}</b>. After the next change, a pull request named “SpecKeel records” appears there.</p>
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
      {cli && <p className="lede">A terminal{s.label ? ` on ${s.label}` : ''} asks to connect. Check that it shows the code <b className="code">{s.code}</b>.</p>}
      {!s.installed ? (
        <>
          <p className="lede">The SpecKeel app is not installed on this repository yet. GitHub brings you back here afterwards.</p>
          <p><a className="button" href={s.installUrl}>Install on GitHub</a></p>
        </>
      ) : (
        <>
          <p className="lede">{linking ? 'The app is installed. Link this project to the repository.' : s.project ? `You are in project ${s.project}.` : 'The app is installed. Create the project for this repository.'}</p>
          <button onClick={connect}>{linking ? 'Link repository' : cli ? 'Connect terminal' : s.project ? 'Continue' : 'Create project'}</button>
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
  const join = () => web('POST', `/join/${code}`).then(() => loadSession()).then(() => {
    use(`gh:${project}`);
    location.hash = role === 'reader' ? '#/' : '#/review'; // the tour opens first for anyone who has not seen it
    location.reload();
  }, (e) => setError(e.reason ?? e.message));
  const canJoin = session.login || email;
  return (
    <div className="welcome">
      <img src="/assets/brand/logo-320.webp" alt="" width="112" height="112" />
      <h1>{invited_by} invited you to {as} {name}</h1>
      <p className="lede">{role === 'reader'
        ? 'You can read the approved spec of this app and see how its parts fit together.'
        : 'AI agents write down how this app works as short cards. You approve each one, or send it back with a reason. One swipe each.'}</p>
      {canJoin
        ? <button onClick={join}>{session.login ? `Join as ${session.login}` : 'Accept invite'}</button>
        : <a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub to accept</a>}
      {!session.login && email && <p className="note">No account needed: this signs you in as {email}.</p>}
      <Failed error={error} />
    </div>
  );
}
