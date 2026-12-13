import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';

const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>();

export const records = sqliteTable('records', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  explain: text('explain').notNull().default(''),
  body: json<Record<string, unknown>>('body').notNull(),
  status: text('status').notNull(),
  scope: text('scope').notNull().default('v1'),
  source: text('source').notNull().default(''),
  version: integer('version').notNull(),
  tags: json<string[]>('tags').notNull(),
  created_by: text('created_by').notNull(),
  updated_by: text('updated_by').notNull(),
  approved_by: text('approved_by'),
  approved_at: text('approved_at'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});

export const links = sqliteTable('links', {
  from: text('from').notNull(),
  rel: text('rel').notNull(),
  to: text('to').notNull(),
  created_by: text('created_by').notNull(),
  created_at: text('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.from, t.rel, t.to] })]);

export const events = sqliteTable('events', {
  id: integer('id').primaryKey(),
  at: text('at').notNull(),
  actor: text('actor').notNull(),
  type: text('type').notNull(),
  record_id: text('record_id'),
  from_version: integer('from_version'),
  to_version: integer('to_version'),
  reason: text('reason').notNull().default(''),
  data: json<unknown>('data'),
});

export const identities = sqliteTable('identities', {
  id: text('id').primaryKey(),
  role: text('role').notNull(),
  token_hash: text('token_hash').unique(),
  created_at: text('created_at').notNull(),
});

export const runs = sqliteTable('runs', {
  id: integer('id').primaryKey(),
  at: text('at').notNull(),
  actor: text('actor').notNull(),
  scenario: text('scenario').notNull(),
  target: text('target').notNull(),
  commit: text('commit').notNull(),
  result: text('result').notNull(),
  details: text('details').notNull().default(''),
});
