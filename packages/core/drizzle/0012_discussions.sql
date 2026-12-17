CREATE TABLE `assignments` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`record` text NOT NULL,
	`assigned_by` text NOT NULL,
	`assignee` text NOT NULL,
	`level` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `discussion_seen` (
	`project_id` text NOT NULL,
	`who` text NOT NULL,
	`record` text NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`project_id`, `who`, `record`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `proposal_revisions` (
	`proposal` integer NOT NULL,
	`revision` integer NOT NULL,
	`option` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`proposal`, `revision`)
);
--> statement-breakpoint
CREATE TABLE `proposals` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`record` text NOT NULL,
	`author` text NOT NULL,
	`option` text NOT NULL,
	`reason` text NOT NULL,
	`revision` integer NOT NULL,
	`status` text NOT NULL,
	`assignment` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `replies` (
	`id` integer PRIMARY KEY NOT NULL,
	`thread` integer NOT NULL,
	`author` text NOT NULL,
	`text` text NOT NULL,
	`proposal_revision` integer,
	`history` text NOT NULL,
	`created_at` text NOT NULL,
	`edited_at` text
);
--> statement-breakpoint
CREATE TABLE `threads` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`record` text NOT NULL,
	`proposal` integer,
	`option` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
