// Build status (TERM-055): how far the code is with an approved behaviour card, shown next to its review status.
import { useState } from 'react';
import { call, type Build, type Me } from './api.ts';

export const BUILD_LABELS: Record<Build['state'], string> = { 'not-started': 'Not started', 'in-progress': 'In progress', built: 'Built', 'needs-update': 'Needs update' };
const days = (iso?: string) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : 0);
const prNumber = (url?: string) => url?.match(/\/pull\/(\d+)/)?.[1];

/** One line: "Built for v3 (confirmed)", "Needs update: built for v3, card now v4", "In progress for 9 days". */
export function buildText(b: Build, version: number) {
  if (b.state === 'not-started') return 'Not started';
  if (b.state === 'in-progress') return days(b.at) > 7 ? `In progress for ${days(b.at)} days` : 'In progress';
  if (b.state === 'needs-update') return `Needs update: built for v${b.card_version}, card now v${version}`;
  const pr = prNumber(b.proof?.pr);
  return `Built for v${b.card_version} (${b.confirmed ? 'confirmed' : `claimed${pr ? `, PR #${pr}` : ''}`})`;
}

export function BuildBadge({ b, version }: { b: Build; version: number }) {
  const stale = b.state === 'in-progress' && days(b.at) > 7;
  return <span className={`build build-${b.state}${stale ? ' stale' : ''}`} title="Build status: how far the code is with this card">{buildText(b, version)}</span>;
}

/** Counts of a part's cards by build status, for the part's heading (SC-046). */
export function BuildCounts({ builds }: { builds: Build[] }) {
  if (!builds.length) return null;
  const n = (s: Build['state']) => builds.filter((b) => b.state === s).length;
  return <p className="build-counts">{(['built', 'in-progress', 'not-started', 'needs-update'] as const).map((s) => `${BUILD_LABELS[s]} ${n(s)}`).join(' · ')}</p>;
}

/** Card page: the build status, with controls for people to correct it (INV-042). Agents set it with kb_mark_build. */
export function BuildPanel({ id, version, b, role, onChange }: { id: string; version: number; b: Build; role: Me['role']; onChange: () => void }) {
  const [proof, setProof] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const human = role === 'owner' || role === 'reviewer';
  const mark = async (state: 'not-started' | 'in-progress' | 'built') => {
    setBusy(true);
    setError('');
    const p = proof.trim();
    const input = state !== 'built' ? {} : /^https:\/\//i.test(p) ? { pr: p } : /^\d+$/.test(p) ? { run: Number(p) } : { commit: p };
    try { await call('build_mark', { id, state, ...input }); setProof(''); onChange(); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  return (
    <section className="build-panel" aria-labelledby="build-h">
      <h2 id="build-h">Build status</h2>
      <p><BuildBadge b={b} version={version} />{b.by && <small> set by {b.by}{b.note ? `: ${b.note}` : ''}</small>}</p>
      {b.proof?.pr && <p className="note">Proof: <a href={b.proof.pr} target="_blank" rel="noreferrer">pull request</a></p>}
      {b.proof?.commit && <p className="note">Proof: commit <code>{b.proof.commit}</code></p>}
      {b.proof?.run !== undefined && <p className="note">Proof: passing run {b.proof.run}</p>}
      {human && (
        <details className="build-edit">
          <summary>Correct the build status</summary>
          <label>Proof for Built: a pull request link, a commit, or a run number
            <input value={proof} onChange={(e) => setProof(e.target.value)} placeholder="https://github.com/…/pull/20" />
          </label>
          <div className="row">
            <button className="small" disabled={busy || !proof.trim()} onClick={() => mark('built')}>Mark built</button>
            <button className="small secondary" disabled={busy} onClick={() => mark('in-progress')}>In progress</button>
            <button className="small quiet" disabled={busy} onClick={() => mark('not-started')}>Not started</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </details>
      )}
    </section>
  );
}
