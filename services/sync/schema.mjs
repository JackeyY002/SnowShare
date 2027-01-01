import { sqliteTable, integer, text, primaryKey, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const trips = sqliteTable('shared_trips', {
  id: text('id').primaryKey(),
  owner: text('owner').notNull(),
  editor: text('editor').notNull(),
  revision: integer('revision').notNull(),
  body: text('body').notNull(),
  modified: integer('modified').notNull(),
});

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  nickname: text('nickname').notNull(),
  created: integer('created').notNull(),
});

export const journeys = sqliteTable('journeys', {
  id: text('id').primaryKey(),
  owner: text('owner').notNull().references(() => accounts.id),
  body: text('body').notNull(),
  revision: integer('revision').notNull(),
  invite: text('invite'),
  created: integer('created').notNull(),
  modified: integer('modified').notNull(),
});

export const access = sqliteTable('journey_access', {
  journey: text('journey').notNull().references(() => journeys.id, { onDelete:'cascade' }),
  account: text('account').notNull().references(() => accounts.id),
  member: text('member').notNull(),
}, t => [
  primaryKey({ columns: [t.account, t.journey] }),
  uniqueIndex('claimed_member').on(t.journey, t.member),
]);

// Only an opaque ID survives deletion, never the journey, link or owner.
export const retiredJourneys = sqliteTable('retired_journeys', {
  id: text('id').primaryKey(),
});
