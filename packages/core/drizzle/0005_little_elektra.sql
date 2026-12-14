CREATE TABLE `grants` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`login` text NOT NULL,
	`client_name` text NOT NULL,
	`client_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grants_token_hash_unique` ON `grants` (`token_hash`);
--> statement-breakpoint
CREATE TABLE `grant_projects` (
	`grant_id` text NOT NULL,
	`project_id` text NOT NULL,
	`identity_id` text NOT NULL,
	PRIMARY KEY(`grant_id`, `project_id`),
	FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);