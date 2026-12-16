// Public read-only links: the spec for people who will not sign in. The owner picks what the link shows when making it;
// the server enforces every choice here, so the page a visitor gets never holds more than the link allows.
import { createHash } from 'node:crypto';
import { and, eq, isNull, gt, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { links, projects, records, shareLinks } from './schema.ts';
import type * as schema from './schema.ts';
import { SHARE_KINDS, SHARE_LEVELS, SHARE_PREFIX, type Kind, type ShareLevel } from './kinds.ts';
import { buildGraph } from './insight.ts';

type DB = BetterSQLite3Database<typeof schema>;

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const rank = (l: ShareLevel) => SHARE_LEVELS.indexOf(l);
const gone = () => Object.assign(new Error('This link expired or was turned off. Ask the person who shared it for a new one.'), { rule: 'share-link-gone', status: 404 });

/** A link that works now: the token's hash matches, it is not turned off, and it has not expired. */
export function liveShareLink(db: DB, token: string) {
  if (typeof token !== 'string' || !token.startsWith(SHARE_PREFIX) || token.length > 100) return undefined;
  return db.select().from(shareLinks).where(and(eq(shareLinks.token_hash, hash(token)), isNull(shareLinks.revoked_at), gt(shareLinks.expires_at, new Date().toISOString()))).get();
}

export type PublicRecord = {
  id: string; kind: string; title: string; status: string;
  summary?: string; explain?: string; body?: Record<string, unknown>; diagram?: string;
  glossary?: { term: string; explanation: string }[]; links?: { from: string; rel: string; to: string }[];
  tags?: string[]; source?: string; version?: number; approved_at?: string | null;
};

/** A DEC's outcome without the rest of its body: what titles and summaries show of a choice. */
const decisionOnly = (body: Record<string, unknown>, withReason: boolean) => {
  const b = body as { options?: { id: string; label: string }[]; chosen?: string; reason?: string };
  return { options: (b.options ?? []).map(({ id, label }) => ({ id, label })), ...(b.chosen ? { chosen: b.chosen } : {}), ...(withReason && b.reason ? { reason: b.reason } : {}) };
};

/**
 * What a visitor with the link may read, or throws (status 404) when the link is unknown, turned off or expired.
 * Never in it: people (who wrote, approved or changed a card), comments, history, members, tokens, other projects,
 * cards the link's statuses and kinds leave out, and links or graph edges that reach them.
 */
export function publicSpec(db: DB, token: string) {
  const l = liveShareLink(db, token);
  if (!l) throw gone();
  const level = l.level as ShareLevel;
  const kinds = new Set((l.kinds ?? SHARE_KINDS).filter((k) => SHARE_KINDS.includes(k as Kind)));
  const statuses = new Set(l.statuses);
  const recs = db.select().from(records).where(eq(records.project_id, l.project_id)).all()
    .filter((r) => kinds.has(r.kind) && statuses.has(r.status))
    .sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }));
  const shown = new Set(recs.map((r) => r.id));
  const allLinks = db.select().from(links).where(eq(links.project_id, l.project_id)).all()
    .filter((x) => shown.has(x.from) && shown.has(x.to)).map(({ from, rel, to }) => ({ from, rel, to }));
  // Edges only among the cards shown: grouping by part must not reveal that a hidden card exists.
  const { edges } = buildGraph(recs, allLinks);

  const out: PublicRecord[] = recs.map((r) => {
    const base: PublicRecord = { id: r.id, kind: r.kind, title: r.title, status: r.status };
    if (r.kind === 'DEC' && rank(level) < rank('standard')) base.body = decisionOnly(r.body, rank(level) >= rank('summaries'));
    if (rank(level) >= rank('summaries')) base.summary = r.summary;
    if (rank(level) >= rank('standard')) Object.assign(base, { explain: r.explain, body: r.body, ...(r.diagram && { diagram: r.diagram }) });
    if (level === 'full') Object.assign(base, {
      glossary: r.glossary, tags: r.tags, source: r.source, version: r.version, approved_at: r.approved_at,
      links: allLinks.filter((x) => x.from === r.id || x.to === r.id),
    });
    return base;
  });

  db.update(shareLinks).set({ opens: sql`${shareLinks.opens} + 1`, last_opened_at: new Date().toISOString() }).where(eq(shareLinks.id, l.id)).run();
  const p = db.select({ name: projects.name }).from(projects).where(eq(projects.id, l.project_id)).get()!;
  return {
    project: { name: p.name },
    // The owner's note on the link is for the owner only.
    link: { level, statuses: l.statuses, kinds: l.kinds, expires_at: l.expires_at },
    records: out,
    // What part each card sits under (the spec groups by it); word-use edges are not needed for that.
    edges: edges.filter((e) => e.source !== 'term').map(({ from, to, source }) => ({ from, to, source })),
  };
}

export const shareTokenHash = hash;
