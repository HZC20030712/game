CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`title_en` text NOT NULL,
	`title_zh` text,
	`tagline_en` text,
	`tagline_zh` text,
	`description_en` text,
	`description_zh` text,
	`creator_name` text,
	`creator_url` text,
	`play_url` text NOT NULL,
	`normalized_play_url` text,
	`cover_url` text,
	`cover_webp_url` text,
	`source_url` text NOT NULL,
	`source_site` text DEFAULT 'tryaigame' NOT NULL,
	`genres_json` text DEFAULT '[]' NOT NULL,
	`platforms_json` text DEFAULT '[]' NOT NULL,
	`ai_models_json` text DEFAULT '[]' NOT NULL,
	`ai_usage_json` text DEFAULT '[]' NOT NULL,
	`engine` text,
	`pricing_type` text DEFAULT 'free' NOT NULL,
	`price_text` text,
	`is_open_source` integer DEFAULT false NOT NULL,
	`curation_tier` text DEFAULT 'tier1_embeddable' NOT NULL,
	`embeddable` integer DEFAULT false NOT NULL,
	`embed_reason` text,
	`http_status` integer,
	`release_date` text,
	`trending_x_rank` integer,
	`trending_steam_rank` integer,
	`trending_steam_players` integer,
	`play_count` integer DEFAULT 0 NOT NULL,
	`is_published` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `games_slug_unique` ON `games` (`slug`);--> statement-breakpoint
CREATE INDEX `games_curation_tier_idx` ON `games` (`curation_tier`);--> statement-breakpoint
CREATE INDEX `games_embeddable_idx` ON `games` (`embeddable`);--> statement-breakpoint
CREATE INDEX `games_published_idx` ON `games` (`is_published`);