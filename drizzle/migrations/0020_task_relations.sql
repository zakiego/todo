CREATE TABLE `task_relations` (
	`task_id` text NOT NULL,
	`related_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_relations_pair_idx` ON `task_relations` (`task_id`,`related_id`);--> statement-breakpoint
CREATE INDEX `task_relations_related_idx` ON `task_relations` (`related_id`);