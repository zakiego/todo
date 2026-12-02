CREATE TABLE `recurring_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text,
	`title` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`due_time` text,
	`priority` text DEFAULT 'none' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`frequency` text NOT NULL,
	`interval` integer DEFAULT 1 NOT NULL,
	`weekdays` text,
	`day_of_month` integer,
	`start_date` text NOT NULL,
	`end_date` text,
	`end_count` integer,
	`next_date` text,
	`generated_count` integer DEFAULT 0 NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `recurring_user_idx` ON `recurring_rules` (`user_id`);--> statement-breakpoint
CREATE INDEX `recurring_next_idx` ON `recurring_rules` (`next_date`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `recurring_id` text;--> statement-breakpoint
CREATE INDEX `tasks_recurring_idx` ON `tasks` (`recurring_id`);