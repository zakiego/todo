CREATE TABLE `focus_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`task_id` text,
	`label` text DEFAULT '' NOT NULL,
	`kind` text DEFAULT 'focus' NOT NULL,
	`mode` text DEFAULT 'timer' NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`planned_seconds` integer,
	`started_at` integer NOT NULL,
	`paused_at` integer,
	`paused_seconds` integer DEFAULT 0 NOT NULL,
	`ends_at` integer,
	`ended_at` integer,
	`focused_seconds` integer DEFAULT 0 NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `focus_user_started_idx` ON `focus_sessions` (`user_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `focus_user_task_idx` ON `focus_sessions` (`user_id`,`task_id`);--> statement-breakpoint
CREATE INDEX `focus_ends_idx` ON `focus_sessions` (`ends_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `focus_one_live_idx` ON `focus_sessions` (`user_id`) WHERE status in ('running', 'paused');