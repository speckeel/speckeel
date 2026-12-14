import { useState } from 'react';
import { session, web } from './api.ts';
import { Failed, useLoad } from './shared.tsx';

/** The remote MCP address for a project: /mcp works too; the project in the path only preselects it at sign-in. */
export const mcpUrl = (project: string) => `${location.origin}/mcp/${encodeURIComponent(project)}`;
const RETURN = 'speckeel.connect-return';

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <pre>{text}</pre>
      <button className="quiet" aria-live="polite" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** One primary path (Claude Code), the rest folded: claude.ai connector, other MCP clients, `npx speckeel init` in the repo. */
export function HowToConnect({ project }: { project: string }) {
  const url = mcpUrl(project);
  return (
    <div className="howto">
      <p className="note">Run this in a terminal with Claude Code. The agent asks you to sign in the first time; approve it and you are done.</p>
      <Copy text={`claude mcp add --transport http speckeel ${url}`} />
      <details>
        <summary>Claude on the web, phone or desktop</summary>
        <p className="note">On claude.ai open Settings, then Connectors, then Add custom connector, and paste this address. It then works in every Claude app.</p>
        <Copy text={url} />
      </details>
      <details>
        <summary>Cursor, VS Code and other agents</summary>
        <p className="note">Add a remote (HTTP) MCP server named speckeel with this address.</p>
        <Copy text={url} />
      </details>
      <details>
        <summary>For everyone who clones the repo</summary>
        <p className="note">In a clone, with Node 22.18 or later. It adds the agent skills and a <code>.mcp.json</code>, so every teammate's agent connects.</p>
        <Copy text="npx speckeel init" />
      </details>
    </div>
  );
}

/** Consent for an MCP client's sign-in (/oauth/authorize sends people here): pick the project, allow or cancel. */
export function ConnectAgent({ id }: { id: string }) {
  const [req] = useLoad(() => (session.login ? web<{ client: string; host: string; hint: string | null; projects: { project: string; name: string; repo: string | null }[] }>('GET', `/oauth/requests/${id}`) : Promise.reject(new Error(''))), [id]);
  const [picked, setPicked] = useState<string>();
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<string>();
  if (!session.login) return (
    <>
      <h1>Connect your agent</h1>
      <p className="lede">An app asks to work in one of your SpecKeel projects. Sign in to choose which one.</p>
      <p><a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub</a></p>
    </>
  );
  const r = req.data;
  if (!r) return <Failed error={req.error} />;
  const project = picked ?? (r.projects.some((p) => p.project === r.hint) ? r.hint! : r.projects.length === 1 ? r.projects[0].project : undefined);
  const answer = async (verb: 'approve' | 'deny') => {
    try {
      const { redirect } = await web<{ redirect: string }>('POST', `/oauth/requests/${id}/${verb}`, verb === 'approve' ? { project } : undefined);
      setSent(verb);
      location.href = redirect;
    } catch (e: any) { setError(e.reason ?? e.message); }
  };
  if (sent) return (
    <>
      <h1>{sent === 'approve' ? 'Agent connected' : 'Cancelled'}</h1>
      <p className="lede">{sent === 'approve' ? `Go back to ${r.client}; it can use SpecKeel now.` : `${r.client} was not connected.`} You can close this tab.</p>
    </>
  );
  return (
    <>
      <h1>Connect {r.client}</h1>
      <p className="lede"><b>{r.client}</b> ({r.host}) asks to work in a SpecKeel project as an agent: it reads approved records and drafts new ones. It cannot approve anything.</p>
      {r.projects.length ? (
        <fieldset className="options">
          <legend className="sr">Project</legend>
          {r.projects.map((p) => (
            <label key={p.project} className={`option${p.project === project ? ' picked' : ''}`}>
              <input type="radio" name="project" checked={p.project === project} onChange={() => setPicked(p.project)} />
              <span className="opt-label">{p.name}</span>
              <small>{p.repo ?? p.project}</small>
            </label>
          ))}
        </fieldset>
      ) : <p>You have no project you can connect agents to yet.</p>}
      <p><a href="#/new" onClick={() => sessionStorage.setItem(RETURN, location.hash)}>Create a project for another repository</a></p>
      <div className="actions">
        <div className="row">
          <button className="secondary" onClick={() => answer('deny')}>Cancel</button>
          <button disabled={!project} onClick={() => answer('approve')}>Allow</button>
        </div>
      </div>
      <Failed error={error} />
    </>
  );
}

/** Set when "New project" was opened from a consent page, so the project-ready screen can lead back to it. */
export const connectReturn = () => sessionStorage.getItem(RETURN);
export const clearConnectReturn = () => sessionStorage.removeItem(RETURN);

