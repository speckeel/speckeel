CREATE TABLE `events` (
	`project_id` text NOT NULL,
	`id` integer NOT NULL,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`type` text NOT NULL,
	`record_id` text,
	`from_version` integer,
	`to_version` integer,
	`reason` text DEFAULT '' NOT NULL,
	`data` text,
	PRIMARY KEY(`project_id`, `id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `identities` (
	`project_id` text NOT NULL,
	`id` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text,
	`created_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identities_token_hash_unique` ON `identities` (`token_hash`);--> statement-breakpoint
CREATE TABLE `links` (
	`project_id` text NOT NULL,
	`from` text NOT NULL,
	`rel` text NOT NULL,
	`to` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `from`, `rel`, `to`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `records` (
	`project_id` text NOT NULL,
	`id` text NOT NULL,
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
	`updated_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`scenario` text NOT NULL,
	`target` text NOT NULL,
	`commit` text NOT NULL,
	`result` text NOT NULL,
	`details` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
