ALTER TABLE `tasks` ADD `parent_id` text;--> statement-breakpoint
CREATE INDEX `tasks_user_parent_idx` ON `tasks` (`user_id`,`parent_id`);