CREATE TABLE `account_checkout` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_session_id` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_checkout_user_idx` ON `account_checkout` (`user_id`);--> statement-breakpoint
CREATE TABLE `account_deletion` (
	`user_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`file_keys` text NOT NULL,
	`billing_records` text NOT NULL,
	`updated_at` integer NOT NULL,
	`retain_until` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_mutation_lock` (
	`user_id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL
);
