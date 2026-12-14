ALTER TABLE `identities` ADD `github_login` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `repo` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `branch` text DEFAULT 'speckeel/records' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `synced_event` integer DEFAULT 0 NOT NULL;