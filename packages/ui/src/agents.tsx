import { useState } from 'react';
import { session, web } from './api.ts';
import { track } from './track.ts';
import { Failed, PageHead, useLoad } from './shared.tsx';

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

/** One-click install links: Cursor takes base64 JSON, VS Code URL-encoded JSON. Both open the app, which then asks to sign in. */
export const cursorLink = (url: string) => `https://cursor.com/en/install-mcp?name=speckeel&config=${btoa(JSON.stringify({ url }))}`;
export const vscodeLink = (url: string) => `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'speckeel', type: 'http', url }))}`;

/** Connect an AI tool: one big button per tool, the plain steps under it, what happens next. Rarer paths folded. */
export function HowToConnect({ project }: { project: string }) {
  const url = mcpUrl(project);
  const next = 'The first time your AI uses SpecKeel, a SpecKeel page opens with your projects checked. Uncheck any it should not see, then tap Allow. Then ask it to read a project and draft cards.';
  return (
    <div className="howto">
      <ol className="tools">
        <li>
          <a className="button tool" href={cursorLink(url)}><b>Add to Cursor</b><small>Opens Cursor and adds SpecKeel</small></a>
          <p className="note">In Cursor, press Install. {next}</p>
        </li>
        <li>
          <span className="tool-name"><b>Add to Claude Code</b><small>Paste this in your terminal</small></span>
          <Copy text={`claude mcp add --transport http speckeel ${url}`} />
          <p className="note">{next}</p>
        </li>
        <li>
          <span className="tool-name"><b>Add to Claude (web, desktop or phone)</b><small>Works in every Claude app once added</small></span>
          <p className="note">On claude.ai open Settings, then Connectors, then Add custom connector. Name it SpecKeel and paste this address:</p>
          <Copy text={url} />
        </li>
        <li>
          <a className="button secondary tool" href={vscodeLink(url)}><b>Add to VS Code</b><small>Opens VS Code and adds SpecKeel</small></a>
        </li>
      </ol>
      <details>
        <summary>Another AI tool</summary>
        <p className="note">Add a remote MCP server (also called HTTP or Streamable HTTP) named speckeel with this address:</p>
        <Copy text={url} />
      </details>
      <details>
        <summary>For everyone who clones the repository</summary>
        <p className="note">In a clone, with Node 22.18 or later. It adds the agent skills and a <code>.mcp.json</code>, so every teammate's AI connects. Plugins for Cursor, Codex and Claude Code: <a href="https://github.com/speckeel/speckeel-plugins">speckeel-plugins</a>.</p>
        <Copy text="npx speckeel init" />
      </details>
    </div>
  );
}

/** Consent for an MCP client's sign-in (/oauth/authorize sends people here): check the projects, allow or cancel. */
export function ConnectAgent({ id }: { id: string }) {
  const [req] = useLoad(() => (session.login ? web<{ client: string; host: string; hint: string | null; projects: { project: string; name: string; repo: string | null }[] }>('GET', `/oauth/requests/${id}`) : Promise.reject(new Error(''))), [id]);
  const [picked, setPicked] = useState<string[]>();
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<string>();
  if (!session.login) return (
    <>
      <h1>Connect your agent</h1>
      <p className="lede">An app asks to work in your SpecKeel projects. Sign in to choose which ones.</p>
      <p><a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub</a></p>
    </>
  );
  const r = req.data;
  if (!r) return <Failed error={req.error} />;
  // Nothing checked by default, except the one project named by the MCP resource hint (e.g. /mcp/shop).
  const chosen = picked ?? (r.hint && r.projects.some((p) => p.project === r.hint) ? [r.hint] : []);
  const toggle = (project: string) => setPicked(chosen.includes(project) ? chosen.filter((p) => p !== project) : [...chosen, project]);
  const answer = async (verb: 'approve' | 'deny') => {
    try {
      const { redirect } = await web<{ redirect: string }>('POST', `/oauth/requests/${id}/${verb}`, verb === 'approve' ? { projects: chosen } : undefined);
      if (verb === 'approve') track('agent-connected');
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
      <p className="lede"><b>{r.client}</b> ({r.host}) asks to work in your SpecKeel projects as an agent: it reads approved records and drafts new ones. It cannot approve anything unless an owner turns on yolo mode for it later, in Project settings. Check only the projects it should see.</p>
      {r.projects.length ? (
        <fieldset className="options">
          <legend className="sr">Projects</legend>
          {r.projects.map((p) => (
            <label key={p.project} className={`option${chosen.includes(p.project) ? ' picked' : ''}`}>
              <input type="checkbox" name="project" checked={chosen.includes(p.project)} onChange={() => toggle(p.project)} />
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
          <button disabled={!chosen.length} onClick={() => answer('approve')}>Allow</button>
        </div>
      </div>
      <Failed error={error} />
    </>
  );
}

type ConnProject = { project: string; name: string; repo: string | null };
type Conns = { available: ConnProject[]; connections: { id: string; client: string; projects: string[] }[] };

/** Projects already on a connection, plus any the person may add, including ones they can no longer open. */
const optionsFor = (available: ConnProject[], current: string[]) => [
  ...available,
  ...current.filter((id) => !available.some((p) => p.project === id)).map((id) => ({ project: id, name: id, repo: null })),
];

/** Add or remove projects on a connection that is already installed. The token does not change. */
export function Connections() {
  const [conns, reload] = useLoad(() => (session.login ? web<Conns>('GET', '/oauth/connections') : Promise.resolve({ available: [], connections: [] })), []);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string>();
  if (!session.login) return (
    <>
      <h1>Agent connections</h1>
      <p className="lede">Sign in to choose which projects a connected app may work in.</p>
      <p><a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub</a></p>
    </>
  );
  const data = conns.data;
  if (!data) return <Failed error={conns.error} />;
  const selection = (id: string, current: string[]) => picked[id] ?? current;
  const toggle = (id: string, current: string[], project: string) => {
    const now = selection(id, current);
    setPicked({ ...picked, [id]: now.includes(project) ? now.filter((p) => p !== project) : [...now, project] });
  };
  const save = async (id: string, projects: string[]) => {
    try {
      await web('POST', `/oauth/connections/${id}`, { projects });
      setPicked((prev) => { const next = { ...prev }; delete next[id]; return next; });
      setError(undefined);
      reload();
    } catch (e: any) { setError(e.reason ?? e.message); }
  };
  return (
    <>
      <PageHead back={['#/projects', 'Projects']} title="Agent connections"
        lede="Each connected app keeps one token. Check the projects it may work in, then save. You do not connect again." />
      {!data.connections.length && <p>No app is connected yet. Open a project and use Connect an AI tool.</p>}
      {data.connections.map((c) => {
        const selected = selection(c.id, c.projects);
        return (
          <section key={c.id}>
            <h2>{c.client}</h2>
            <fieldset className="options">
              <legend className="sr">Projects for {c.client}</legend>
              {optionsFor(data.available, c.projects).map((p) => (
                <label key={p.project} className={`option${selected.includes(p.project) ? ' picked' : ''}`}>
                  <input type="checkbox" checked={selected.includes(p.project)} onChange={() => toggle(c.id, c.projects, p.project)} />
                  <span className="opt-label">{p.name}</span>
                  <small>{p.repo ?? p.project}</small>
                </label>
              ))}
            </fieldset>
            <div className="row">
              <button onClick={() => save(c.id, selected)}>Save</button>
              <button className="secondary" onClick={() => save(c.id, [])}>Disconnect</button>
            </div>
          </section>
        );
      })}
      <Failed error={error} />
    </>
  );
}

/** Set when "New project" was opened from a consent page, so the project-ready screen can lead back to it. */
export const connectReturn = () => sessionStorage.getItem(RETURN);
export const clearConnectReturn = () => sessionStorage.removeItem(RETURN);

