ALTER TABLE `records` ADD `diagram` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `wording_requests` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`record_id` text NOT NULL,
	`type` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`asked_by` text NOT NULL,
	`asked_at` text NOT NULL,
	`card_version` integer NOT NULL,
	`state` text NOT NULL,
	`cr_id` text,
	`answered_version` integer,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `wording_requests_record` ON `wording_requests` (`project_id`,`record_id`);
