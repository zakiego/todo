CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text,
	`name` text NOT NULL,
	`color` text DEFAULT 'slate' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_scope_name_idx` ON `tags` (`user_id`,`project_id`,lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX `tags_universal_name_idx` ON `tags` (`user_id`,lower("name")) WHERE project_id is null;--> statement-breakpoint
ALTER TABLE `recurring_rules` ADD `tag_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `task_tags` ADD `tag_id` text DEFAULT '' NOT NULL;