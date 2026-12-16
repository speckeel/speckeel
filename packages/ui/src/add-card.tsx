// SC-041 (DEC-024 simple form, DEC-028 lands as a draft): a person adds a card from inside a part with a title, a one-sentence
// summary and what the card should say in plain words. An agent fills in the details later; until then the card shows "Details needed".
import { useState } from 'react';
import { ADD_KINDS } from '@speckeel/core/kinds';
import { call, type Rec } from './api.ts';
import { kindOf } from './kinds.tsx';
import { Sheet } from './review.tsx';

export function AddCard({ part }: { part: Pick<Rec, 'id' | 'title'> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="small secondary add-card no-print" onClick={() => setOpen(true)}>Add a card</button>
      {open && <AddCardSheet part={part} onClose={() => setOpen(false)} />}
    </>
  );
}

export function AddCardSheet({ part, onClose }: { part: Pick<Rec, 'id' | 'title'>; onClose: () => void }) {
  const [kind, setKind] = useState<string>('INV');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [explain, setExplain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const missing = { title: !title.trim(), summary: !summary.trim(), explain: !explain.trim() };
  const save = async () => {
    setBusy(true); setError(undefined);
    try {
      const r = await call<Rec>('add_card', { kind, title: title.trim(), summary: summary.trim(), explain: explain.trim(), part: part.id });
      location.hash = `#/r/${r.id}`;
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Sheet label="Add a card" onClose={onClose}>
      <p className="sheet-title">Add a card to {part.title}</p>
      <form className="add-card-form" onSubmit={(e) => { e.preventDefault(); if (!busy && !Object.values(missing).some(Boolean)) save(); }}>
        <label>Kind
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {ADD_KINDS.map((k) => <option key={k} value={k}>{kindOf(k).name}</option>)}
          </select>
          <small>{kindOf(kind).says}</small>
        </label>
        <label>Title
          <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} aria-invalid={missing.title} />
          {missing.title && <small className="need">Needs a short title.</small>}
        </label>
        <label>Summary
          <input value={summary} maxLength={400} onChange={(e) => setSummary(e.target.value)} aria-invalid={missing.summary} />
          {missing.summary && <small className="need">Needs one plain sentence that says what the card is about.</small>}
        </label>
        <label>What it should say
          <textarea rows={4} value={explain} maxLength={4000} onChange={(e) => setExplain(e.target.value)} aria-invalid={missing.explain} />
          {missing.explain && <small className="need">Say in plain words what the card should say. An agent writes the details from it.</small>}
        </label>
        <p className="note">The card is saved as a draft. An agent fills in the details from what you wrote, then sends it for review.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="export-go">
          <button type="submit" disabled={busy || Object.values(missing).some(Boolean)}>Save</button>
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Sheet>
  );
}
