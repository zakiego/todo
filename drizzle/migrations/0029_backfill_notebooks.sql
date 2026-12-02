-- Each day's Notebook page becomes a notebook of its own, titled by its day
-- ("18 November 2026") and dated by its last save, so nothing written is lost.
INSERT INTO `notebooks` (`id`, `user_id`, `title`, `text`, `created_at`, `updated_at`)
SELECT
  'nb_' || lower(hex(randomblob(10))),
  `user_id`,
  CAST(strftime('%d', `day`) AS INTEGER) || ' ' ||
    CASE strftime('%m', `day`)
      WHEN '01' THEN 'January' WHEN '02' THEN 'February' WHEN '03' THEN 'March'
      WHEN '04' THEN 'April' WHEN '05' THEN 'May' WHEN '06' THEN 'June'
      WHEN '07' THEN 'July' WHEN '08' THEN 'August' WHEN '09' THEN 'September'
      WHEN '10' THEN 'October' WHEN '11' THEN 'November' ELSE 'December'
    END || ' ' || strftime('%Y', `day`),
  `text`,
  `updated_at`,
  `updated_at`
FROM `notebook_pages`;
