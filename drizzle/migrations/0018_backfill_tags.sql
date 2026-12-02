-- Custom SQL migration file, put your code below! --

-- Tags become rows. Every name a user has put on a task, or in a repeating
-- rule's template, becomes one universal tag. A name is normalized the way
-- src/lib/tags.ts does it (trimmed, one leading "#" dropped) and matched on
-- lower(), like the unique index, so "Input" and "input" are one tag, spelled
-- the way it's used most (on tasks, in a tie). Backfilled tags stay slate:
-- today's chips look the same. Rule JSON that isn't an array of names counts as
-- no names.
INSERT INTO `tags` (`id`, `user_id`, `project_id`, `name`, `color`, `created_at`)
SELECT 'tag_' || lower(hex(randomblob(10))), `user_id`, NULL, `name`, 'slate', unixepoch()
FROM (
  SELECT `user_id`, `name`,
    row_number() OVER (
      PARTITION BY `user_id`, lower(`name`) ORDER BY count(*) DESC, sum(`on_task`) DESC, `name`
    ) AS `pick`
  FROM (
    SELECT `user_id`, `on_task`,
      trim(CASE WHEN substr(`raw`, 1, 1) = '#' THEN substr(`raw`, 2) ELSE `raw` END, ' ' || char(9, 10, 13)) AS `name`
    FROM (
      SELECT `user_id`, 1 AS `on_task`, trim(`tag`, ' ' || char(9, 10, 13)) AS `raw` FROM `task_tags`
      UNION ALL
      SELECT r.`user_id`, 0, trim(j.`value`, ' ' || char(9, 10, 13))
      FROM `recurring_rules` r,
        json_each(CASE WHEN json_valid(r.`tags`) AND json_type(r.`tags`) = 'array' THEN r.`tags` ELSE '[]' END) j
      WHERE j.`type` = 'text'
    )
  )
  WHERE `name` <> ''
  GROUP BY `user_id`, `name`
)
WHERE `pick` = 1;
--> statement-breakpoint

-- Point each task's tag at its row. A name that normalizes to nothing matches
-- no tag and keeps the '' default for a moment, until the delete below.
UPDATE `task_tags` SET `tag_id` = coalesce((
  SELECT t.`id` FROM `tags` t
  WHERE t.`user_id` = `task_tags`.`user_id` AND t.`project_id` IS NULL
    AND lower(t.`name`) = lower(trim(
      CASE WHEN substr(trim(`task_tags`.`tag`, ' ' || char(9, 10, 13)), 1, 1) = '#'
        THEN substr(trim(`task_tags`.`tag`, ' ' || char(9, 10, 13)), 2)
        ELSE trim(`task_tags`.`tag`, ' ' || char(9, 10, 13)) END,
      ' ' || char(9, 10, 13)))
), '');
--> statement-breakpoint

-- Two spellings of one name on the same task are now the same tag twice: keep
-- the first. The unique (task_id, tag_id) index goes on after this.
DELETE FROM `task_tags`
WHERE `tag_id` = '' OR rowid NOT IN (SELECT min(rowid) FROM `task_tags` GROUP BY `task_id`, `tag_id`);
--> statement-breakpoint

-- A rule's names become the ids of the same tags.
UPDATE `recurring_rules` SET `tag_ids` = (
  SELECT json_group_array(DISTINCT t.`id`)
  FROM json_each(CASE WHEN json_valid(`recurring_rules`.`tags`) AND json_type(`recurring_rules`.`tags`) = 'array'
      THEN `recurring_rules`.`tags` ELSE '[]' END) j
    JOIN `tags` t ON t.`user_id` = `recurring_rules`.`user_id` AND t.`project_id` IS NULL
      AND lower(t.`name`) = lower(trim(
        CASE WHEN substr(trim(j.`value`, ' ' || char(9, 10, 13)), 1, 1) = '#'
          THEN substr(trim(j.`value`, ' ' || char(9, 10, 13)), 2)
          ELSE trim(j.`value`, ' ' || char(9, 10, 13)) END,
        ' ' || char(9, 10, 13)))
  WHERE j.`type` = 'text'
);
