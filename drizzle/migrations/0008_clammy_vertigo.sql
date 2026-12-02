CREATE TABLE `task_dependencies` (
	`task_id` text NOT NULL,
	`blocked_by_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `task_deps_task_idx` ON `task_dependencies` (`task_id`);--> statement-breakpoint
CREATE INDEX `task_deps_blocker_idx` ON `task_dependencies` (`blocked_by_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `task_deps_pair_idx` ON `task_dependencies` (`task_id`,`blocked_by_id`);