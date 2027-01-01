import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core';

export const trips = sqliteTable('shared_trips', {
  id: text('id').primaryKey(),
  owner: text('owner').notNull(),
  editor: text('editor').notNull(),
  revision: integer('revision').notNull(),
  body: text('body').notNull(),
  modified: integer('modified').notNull(),
});
