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

/** New project: pick a repo, install the app on it if needed, then create (or join) its project. */
export function NewProject({ repo }: { repo?: string }) {
  const [typed, setTyped] = useState('');
  const [repos] = useLoad(() => (session.login ? web<{ repo: string; private: boolean }[]>('GET', '/github/repos') : Promise.resolve([])), []);
  if (!session.login) return <SignIn why="Sign in to connect a GitHub repository to SpecKeel." />;
  if (repo) return <Connect statusPath={`/github/repos/${repo}/status`} connectPath={`/github/repos/${repo}/project`} />;
  return (
    <>
      <PageHead back={['#/projects', 'Projects']} title="New project" lede="Pick a repository you can write to. SpecKeel commits its cards there on a branch and opens one rolling pull request." />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); location.hash = `#/new/${typed.trim()}`; }}>
        <label>Repository<input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="owner/name…" autoComplete="off" pattern="[\w.\-]+/[\w.\-]+" required spellCheck={false} /></label>
        <button type="submit">Next</button>
      </form>
      <Failed error={repos.error} />
      {!!repos.data?.length && (
        <ul className="rows tokens">
          {repos.data.map((r) => <li key={r.repo}><a href={`#/new/${r.repo}`}>{r.repo}</a>{r.private && <small> private</small>}</li>)}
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

function Connect({ statusPath, connectPath, cli }: { statusPath: string; connectPath: string; cli?: boolean }) {
  const [status] = useLoad(() => web<Status>('GET', statusPath), [statusPath]);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const s = status.data;
  if (!s) return <Failed error={status.error} />;
  const connect = async () => {
    try { setDone((await web<{ project: string }>('POST', connectPath)).project); } catch (e: any) { setError(e.reason ?? e.message); }
  };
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
          <p className="lede">{s.project ? `You are in project ${s.project}.` : 'The app is installed. Create the project for this repository.'}</p>
          <button onClick={connect}>{cli ? 'Connect terminal' : s.project ? 'Continue' : 'Create project'}</button>
        </>
      )}
      <Failed error={error} />
    </>
  );
}
