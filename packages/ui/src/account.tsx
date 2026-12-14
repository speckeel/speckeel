// Signed-out screen, and the advanced token page (CI and self-hosted servers without GitHub sign-in).
import { useState } from 'react';
import { addToken, forget, saved, session } from './api.ts';
import { Failed, PageHead } from './shared.tsx';

export function SignIn() {
  return (
    <div className="signin">
      <img src="/assets/brand/logo-320.webp" alt="SpecKeel logo: a galleon with SK on its sail" width="132" height="132" />
      <h1>SpecKeel</h1>
      <p className="lede">Approve the specs and decisions your agents build from.</p>
      {session.github
        ? <a className="button" href={`/auth/github?next=${encodeURIComponent('/app' + location.hash)}`}>Sign in with GitHub</a>
        : <TokenForm />}
      <a href="/">What is SpecKeel?</a>
    </div>
  );
}

function TokenForm() {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string>();
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await addToken(token.trim()); location.hash = '#/'; location.reload(); } catch (err: any) { setError(err.reason ?? err.message); }
  };
  return (
    <form onSubmit={add} className="stack token-form">
      <label>Token<input name="token" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} placeholder="sk_…" required />
        <small>Kept in this browser only.</small></label>
      <button type="submit">Add token</button>
      <Failed error={error} />
    </form>
  );
}

export function UseToken() {
  const pasted = saved().filter((s) => !s.token.startsWith('gh:'));
  return (
    <>
      <PageHead back={['#/projects', 'Projects']} title="Use a token"
        lede="For servers without GitHub sign-in, or to act as a specific identity. Most people never need this: sign in with GitHub instead." />
      <TokenForm />
      {!!pasted.length && (
        <>
          <h2>Tokens in this browser</h2>
          <ul className="rows tokens">
            {pasted.map((s) => (
              <li key={s.token}>
                <span><b>{s.id}</b> {s.role} in {s.project.name}</span>
                <button className="quiet" onClick={() => { forget(s.token); location.reload(); }}>Remove</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
