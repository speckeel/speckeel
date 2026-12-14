import { useState } from 'react';
import { active, call, session, web } from './api.ts';
import { Failed, useLoad } from './shared.tsx';

/** The remote MCP address for a project: /mcp works too; the project in the path only preselects it at sign-in. */
export const mcpUrl = (project: string) => `${location.origin}/mcp/${encodeURIComponent(project)}`;
const RETURN = 'speckeel.connect-return';

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <pre>{text}</pre>
      <button className="quiet" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** Both ways to connect an agent, nothing to install: a remote MCP server (any device), or `npx speckeel init` in the repo. */
export function HowToConnect({ project }: { project: string }) {
  const url = mcpUrl(project);
  return (
    <section className="howto" aria-labelledby="howto-h">
      <h2 id="howto-h">Connect any agent</h2>
      <p className="note">Your agent opens a SpecKeel sign-in the first time; approve it and you are done. No tokens to paste.</p>
      <h3>Claude Code</h3>
      <Copy text={`claude mcp add --transport http speckeel ${url}`} />
      <h3>Claude on the web, phone or desktop</h3>
      <p className="note">On claude.ai open Settings, then Connectors, then Add custom connector, and paste this address. It then works in the Claude apps too, including Claude Code on the web.</p>
      <Copy text={url} />
      <h3>Cursor, VS Code and other MCP clients</h3>
      <p className="note">Add a remote (HTTP) MCP server named speckeel with the address above.</p>
      <h2>Or in your repo</h2>
      <p className="note">In a clone of the repo, with Node 22.18 or later. It adds the agent skills and a <code>.mcp.json</code> for everyone who clones it, and links your terminal for the <code>speckeel</code> commands.</p>
      <Copy text="npx speckeel init" />
    </section>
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

/** Owners: who holds a working token in this project (connected agents included), with revoke. */
export function Access() {
  const me = active()!;
  const [ids, reload] = useLoad(() => call<{ id: string; role: string; github: string | null; created_at: string; token: boolean }[]>('identities'), []);
  const [error, setError] = useState<string>();
  if (!ids.data) return <Failed error={ids.error} />;
  const live = ids.data.filter((i) => i.token);
  return (
    <section aria-labelledby="access-h">
      <h2 id="access-h">Agents and tokens</h2>
      <p className="note">Every connected agent has its own identity. Revoking one stops its token at once; it can sign in again only if an owner or reviewer approves.</p>
      {live.length ? (
        <ul className="rows tokens">
          {live.map((i) => (
            <li key={i.id}>
              <span><b>{i.id}</b> {i.role}<br /><small className="note">since {new Date(i.created_at).toLocaleDateString()}</small></span>
              {i.id !== me.id && <button className="quiet" onClick={() => call('identity_revoke', { id: i.id }).then(reload, (e) => setError(e.reason ?? e.message))}>Revoke</button>}
            </li>
          ))}
        </ul>
      ) : <p className="empty">No tokens in use.</p>}
      <Failed error={error} />
    </section>
  );
}
