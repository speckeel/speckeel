// Pure read models over records, links and events: the relationship graph and the reviewer's preferences.

type R = { id: string; kind: string; title: string; summary: string; explain: string; status: string; body: unknown; source: string; tags: string[] };
type L = { from: string; rel: string; to: string };
type E = { id: number; at: string; type: string; record_id: string | null; data: unknown };

export type Edge = { from: string; rel: string; to: string; source: 'link' | 'body' | 'term' };
export type Node = { id: string; kind: string; title: string; status: string };

const words = (s: string) => s.replace(/[_.-]/g, ' ');

/** Every edge in the project: links, record ids named inside bodies, and TERM words used in titles and summaries. */
export function allEdges(recs: R[], links: L[]): Edge[] {
  const ids = new Set(recs.map((r) => r.id));
  const out: Edge[] = links.map((l) => ({ ...l, source: 'link' }));
  const walk = (from: string, v: unknown, key: string) => {
    if (typeof v === 'string') { if (ids.has(v) && v !== from) out.push({ from, rel: words(key), to: v, source: 'body' }); }
    else if (Array.isArray(v)) v.forEach((x) => walk(from, x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(from, x, k);
  };
  for (const r of recs) walk(r.id, r.body, 'refers to');
  const terms = recs.filter((r) => r.kind === 'TERM' && r.status !== 'rejected' && r.title.length > 2);
  for (const t of terms) {
    const re = new RegExp(`\\b${t.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i');
    for (const r of recs) if (r.id !== t.id && r.kind !== 'TERM' && re.test(`${r.title} ${r.summary} ${r.explain}`)) out.push({ from: r.id, rel: 'uses word', to: t.id, source: 'term' });
  }
  const seen = new Set<string>();
  return out.filter((e) => ids.has(e.from) && ids.has(e.to) && !seen.has(`${e.from}|${e.rel}|${e.to}`) && seen.add(`${e.from}|${e.rel}|${e.to}`));
}

/** The neighbourhood of one record (both directions, up to depth hops), or the whole project when id is left out. */
export function buildGraph(recs: R[], links: L[], id?: string, depth = 1) {
  const edges = allEdges(recs, links);
  let keep = new Set(recs.map((r) => r.id));
  if (id) {
    keep = new Set([id]);
    for (let d = 0, frontier = [id]; d < Math.min(2, Math.max(1, depth)) && frontier.length; d++) {
      const next: string[] = [];
      for (const e of edges) for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) if (frontier.includes(a) && !keep.has(b)) { keep.add(b); next.push(b); }
      frontier = next;
    }
  }
  return {
    center: id ?? null,
    nodes: recs.filter((r) => keep.has(r.id)).map(({ id, kind, title, status }): Node => ({ id, kind, title, status })),
    edges: edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
  };
}

/** What each preset send-back reason asks of agents, in plain words. */
export const ADVICE: Record<string, string> = {
  'Too vague': 'Be concrete: name the exact case, value or screen. This reviewer sends back vague cards.',
  'Wrong': 'Check every claim against the code before submitting, and cite the source path.',
  'Split this up': 'One concern per card: split anything that covers more than one behaviour into separate cards.',
  'Missing a case': 'Cover edge cases and failure paths, not only the happy path.',
  'Confusing words': 'Use the approved words (TERM cards) and plain language; avoid jargon.',
  'Duplicate': 'Search with kb_search before drafting; extend an existing card instead of adding a near copy.',
  'Not now (later)': 'Stay within the current task; set scope "later" on ideas for the future.',
  'Need more info': 'Explain terms a newcomer may not know: add each one to the card\'s glossary (term and a plain explanation) before submitting.',
};
export const MIN_COUNT = 3, MIN_SHARE = 0.3, WINDOW = 200;
export const learnedTag = (reason: string) => `style:${reason.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')}`;

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/**
 * The reviewer's taste from the last WINDOW reviews: approval per kind, send-back reasons, and plain instructions for
 * the reasons that keep coming back (at least MIN_COUNT times and MIN_SHARE of send-backs). Patterns whose learned
 * SKILL card a human turned down are left out.
 */
export function preferences(events: E[], recs: R[]) {
  const byId = new Map(recs.map((r) => [r.id, r]));
  const learned = recs.filter((r) => r.source === 'learned');
  // INV-050: what agents approve or send back in yolo mode says nothing about what people prefer.
  const reviews = events.filter((e) => (e.type === 'approve' || e.type === 'reject') && !(e.data as any)?.yolo && e.record_id && !learned.some((l) => l.id === e.record_id))
    .sort((a, b) => a.id - b.id).slice(-WINDOW);
  const rejects = reviews.filter((e) => e.type === 'reject');
  const kinds = [...new Set(reviews.map((e) => byId.get(e.record_id!)?.kind).filter(Boolean) as string[])].sort();
  const by_kind = kinds.map((kind) => {
    const mine = reviews.filter((e) => byId.get(e.record_id!)?.kind === kind);
    return { kind, approved: mine.filter((e) => e.type === 'approve').length, sent_back: mine.filter((e) => e.type === 'reject').length };
  });
  const counts = new Map<string, number>();
  for (const e of rejects) for (const t of new Set<string>((e.data as any)?.tags ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
  const reasons = [...counts].map(([tag, count]) => ({ tag, count, share: Math.round((100 * count) / rejects.length) / 100 }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  const len = (type: string) => median(reviews.filter((e) => e.type === type).map((e) => byId.get(e.record_id!)?.summary.length ?? 0));
  const off = new Set(learned.filter((l) => l.status === 'rejected').flatMap((l) => l.tags));
  const instructions = reasons.filter((r) => r.count >= MIN_COUNT && r.share >= MIN_SHARE && ADVICE[r.tag] && !off.has(learnedTag(r.tag)))
    .map((r) => ({ pattern: r.tag, says: ADVICE[r.tag], evidence: `${r.tag}: ${r.count} of ${rejects.length} send-backs` }));
  const week = (iso: string) => { const d = new Date(iso); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const weeks = new Map<string, { week: string; approved: number; sent_back: number }>();
  for (const e of reviews) {
    const w = weeks.get(week(e.at)) ?? { week: week(e.at), approved: 0, sent_back: 0 };
    e.type === 'approve' ? w.approved++ : w.sent_back++;
    weeks.set(w.week, w);
  }
  return {
    reviews: reviews.length, sent_back: rejects.length, by_kind, reasons, instructions,
    traits: { median_summary_chars_approved: len('approve'), median_summary_chars_sent_back: len('reject') },
    weeks: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)).slice(-8),
  };
}
