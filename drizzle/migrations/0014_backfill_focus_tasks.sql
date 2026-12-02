-- Custom SQL migration file, put your code below! --

-- A session can now be on several tasks, kept in `tasks` as [{ id, title }].
-- Each session on a task moves there, titled with the label it started with,
-- and the label goes back to meaning only the words typed instead of a task.
UPDATE `focus_sessions`
SET `tasks` = json_array(json_object('id', `task_id`, 'title', `label`)), `label` = ''
WHERE `task_id` IS NOT NULL;
