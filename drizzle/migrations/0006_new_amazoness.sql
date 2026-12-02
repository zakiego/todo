ALTER TABLE `tasks` ADD `status` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `cancelled_at` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `cancel_reason` text;--> statement-breakpoint
CREATE INDEX `tasks_user_status_idx` ON `tasks` (`user_id`,`status`);