DROP INDEX `task_tags_task_idx`;--> statement-breakpoint
DROP INDEX `task_tags_user_tag_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `task_tags_pair_idx` ON `task_tags` (`task_id`,`tag_id`);--> statement-breakpoint
CREATE INDEX `task_tags_user_tag_id_idx` ON `task_tags` (`user_id`,`tag_id`);--> statement-breakpoint
ALTER TABLE `task_tags` DROP COLUMN `tag`;--> statement-breakpoint
ALTER TABLE `recurring_rules` DROP COLUMN `tags`;