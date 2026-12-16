// Specs page search (SC-039): match words in what a person can read on a card, ignoring case and Arabic letter forms.
import type { Rec } from './api.ts';

const MARKS = /[ً-ٰٟـ]/; // tashkeel, the dagger alif and tatweel
const FOLD: Record<string, string> = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };
const foldChar = (ch: string) => FOLD[ch] ?? ch.toLowerCase();

/** Lower case, tashkeel dropped, alef/yeh/teh marbuta forms unified. */
export const fold = (s: string) => [...s].filter((ch) => !MARKS.test(ch)).map(foldChar).join('');

/** The search words, folded; empty when there are none. */
export const words = (q: string) => fold(q).split(/\s+/).filter(Boolean);

const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : v == null ? [] : [String(v)];

/** Everything a person can read on the card: id, title, summary, explanation, details and words explained. */
export const haystack = (r: Rec) => fold([r.id, r.title, r.summary, r.explain, ...strings(r.body), ...(r.glossary ?? []).flatMap((g) => [g.term, g.explanation])].join('\n'));

/** Every word must appear somewhere on the card. */
export const matches = (r: Rec, ws: string[]) => { const h = haystack(r); return ws.every((w) => h.includes(w)); };

/** A card id typed on its own, such as INV-003. */
export const cardId = (q: string) => (/^\s*[a-z]{2,6}-\d{1,5}\s*$/i.test(q) ? q.trim().toUpperCase() : null);

/** Mark the search words on the page with the CSS Custom Highlight API; no DOM changes, so React is unaffected. */
export function highlight(root: HTMLElement | null, ws: string[]) {
  const reg = (globalThis as any).CSS?.highlights;
  if (!reg || typeof (globalThis as any).Highlight !== 'function') return;
  reg.delete('spec-search');
  if (!root || !ws.length) return;
  const ranges: Range[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const raw = n.nodeValue ?? '';
    if (!raw.trim() || (n.parentElement && n.parentElement.closest('.no-print, button, select'))) continue;
    // Fold the node's text, remembering where each folded character came from in the original.
    let folded = '';
    const at: number[] = [];
    for (let i = 0; i < raw.length; i++) {
      if (MARKS.test(raw[i])) continue;
      const f = foldChar(raw[i]);
      for (const ch of f) { folded += ch; at.push(i); }
    }
    at.push(raw.length);
    for (const w of ws) {
      for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + w.length)) {
        const r = document.createRange();
        r.setStart(n, at[i]);
        r.setEnd(n, at[i + w.length - 1] + 1);
        ranges.push(r);
      }
    }
  }
  if (ranges.length) reg.set('spec-search', new (globalThis as any).Highlight(...ranges));
}
