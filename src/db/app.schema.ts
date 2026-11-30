/**
 * Application database schema (non-auth tables).
 * Add your app tables here; keep Better Auth tables in auth.schema.ts.
 */

import { relations } from 'drizzle-orm';
import { integer, sqliteTable, text, index } from 'drizzle-orm/sqlite-core';
import { user } from './auth.schema';
import type { PaymentScene, PaymentStatus, PaymentType, PlanInterval } from '@/payment/types';

/** 
 * Payment: subscription and one-time 
 */
export const payment = sqliteTable(
  'payment',
  {
    id: text('id').primaryKey(),
    priceId: text('price_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    customerId: text('customer_id').notNull(),
    subscriptionId: text('subscription_id'),
    sessionId: text('session_id'),
    invoiceId: text('invoice_id').unique(),
    type: text('type').notNull().$type<PaymentType>(), // 'subscription' | 'one_time'
    scene: text('scene').$type<PaymentScene>(), // 'subscription' | 'lifetime'
    interval: text('interval').$type<PlanInterval>(), // 'month' | 'year'
    status: text('status').notNull().$type<PaymentStatus>(),
    paid: integer('paid', { mode: 'boolean' }).notNull().default(false),
    periodStart: integer('period_start', { mode: 'timestamp_ms' }),
    periodEnd: integer('period_end', { mode: 'timestamp_ms' }),
    cancelAtPeriodEnd: integer('cancel_at_period_end', { mode: 'boolean' }),
    trialStart: integer('trial_start', { mode: 'timestamp_ms' }),
    trialEnd: integer('trial_end', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('payment_user_id_idx').on(table.userId),
    index('payment_customer_id_idx').on(table.customerId),
    index('payment_subscription_id_idx').on(table.subscriptionId),
    index('payment_session_id_idx').on(table.sessionId),
    index('payment_invoice_id_idx').on(table.invoiceId),
    index('payment_paid_idx').on(table.paid),
    index('payment_user_paid_idx').on(table.userId, table.paid),
  ]
);

export const paymentRelations = relations(payment, ({ one }) => ({
  user: one(user, { fields: [payment.userId], references: [user.id] }),
}));

/**
 * User files
 * metadata for files uploaded to R2 (path userfiles/{userId}/xxx);
 * filename = stored name on R2 (e.g. uuid.ext);
 * originalName = user's file name.
 */
export const userFiles = sqliteTable(
  'user_files',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    originalName: text('original_name').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    r2Key: text('r2_key').notNull(),
    isPublic: integer('is_public', { mode: 'boolean' }),
    description: text('description'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('user_files_user_id_idx').on(table.userId),
    index('user_files_r2_key_idx').on(table.r2Key),
  ]
);

export const userFilesRelations = relations(userFiles, ({ one }) => ({
  user: one(user, {
    fields: [userFiles.userId],
    references: [user.id],
  }),
}));

/**
 * Games catalog (populated from structured data pipeline / creators)
 */
export const games = sqliteTable(
  'games',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    titleEn: text('title_en').notNull(),
    titleZh: text('title_zh'),
    taglineEn: text('tagline_en'),
    taglineZh: text('tagline_zh'),
    descriptionEn: text('description_en'),
    descriptionZh: text('description_zh'),
    creatorName: text('creator_name'),
    creatorUrl: text('creator_url'),
    playUrl: text('play_url').notNull(),
    normalizedPlayUrl: text('normalized_play_url'),
    coverUrl: text('cover_url'),
    coverWebpUrl: text('cover_webp_url'),
    sourceUrl: text('source_url').notNull(),
    sourceSite: text('source_site').notNull().default('tryaigame'),
    genresJson: text('genres_json').notNull().default('[]'),
    platformsJson: text('platforms_json').notNull().default('[]'),
    aiModelsJson: text('ai_models_json').notNull().default('[]'),
    aiUsageJson: text('ai_usage_json').notNull().default('[]'),
    engine: text('engine'),
    pricingType: text('pricing_type').notNull().default('free'),
    priceText: text('price_text'),
    isOpenSource: integer('is_open_source', { mode: 'boolean' })
      .notNull()
      .default(false),
    curationTier: text('curation_tier').notNull().default('tier1_embeddable'),
    embeddable: integer('embeddable', { mode: 'boolean' })
      .notNull()
      .default(false),
    embedReason: text('embed_reason'),
    httpStatus: integer('http_status'),
    releaseDate: text('release_date'),
    trendingXRank: integer('trending_x_rank'),
    trendingSteamRank: integer('trending_steam_rank'),
    trendingSteamPlayers: integer('trending_steam_players'),
    playCount: integer('play_count').notNull().default(0),
    isPublished: integer('is_published', { mode: 'boolean' })
      .notNull()
      .default(true),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('games_curation_tier_idx').on(table.curationTier),
    index('games_embeddable_idx').on(table.embeddable),
    index('games_published_idx').on(table.isPublished),
  ]
);