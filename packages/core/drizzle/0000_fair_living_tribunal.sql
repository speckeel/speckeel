CREATE TABLE `events` (
	`id` integer PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`type` text NOT NULL,
	`record_id` text,
	`from_version` integer,
	`to_version` integer,
	`reason` text DEFAULT '' NOT NULL,
	`data` text
);
--> statement-breakpoint
CREATE TABLE `identities` (
	`id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`token_hash` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identities_token_hash_unique` ON `identities` (`token_hash`);--> statement-breakpoint
CREATE TABLE `links` (
	`from` text NOT NULL,
	`rel` text NOT NULL,
	`to` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`from`, `rel`, `to`)
);
--> statement-breakpoint
CREATE TABLE `records` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`explain` text DEFAULT '' NOT NULL,
	`body` text NOT NULL,
	`status` text NOT NULL,
	`scope` text DEFAULT 'v1' NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`version` integer NOT NULL,
	`tags` text NOT NULL,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`approved_by` text,
	`approved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` integer PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`scenario` text NOT NULL,
	`target` text NOT NULL,
	`commit` text NOT NULL,
	`result` text NOT NULL,
	`details` text DEFAULT '' NOT NULL
);
