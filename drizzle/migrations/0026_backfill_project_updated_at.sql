-- Projects had no updated_at before 0025, which filled the new column with 0.
-- Their creation time is the best guess at their last change.
UPDATE `projects` SET `updated_at` = `created_at` WHERE `updated_at` = 0;
