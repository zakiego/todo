-- Custom SQL migration file, put your code below! --

-- `status` lands defaulting to 'open', which is wrong for rows that were already
-- checked off: every pre-existing completed task is a finished one ('done').
-- Cancelled did not exist before this migration, so nothing backfills to it.
UPDATE `tasks` SET `status` = 'done' WHERE `completed` = 1;
