CREATE TABLE `build_marks` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`record_id` text NOT NULL,
	`state` text NOT NULL,
	`card_version` integer NOT NULL,
	`proof` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`by` text NOT NULL,
	`at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `build_marks_record` ON `build_marks` (`project_id`,`record_id`);
