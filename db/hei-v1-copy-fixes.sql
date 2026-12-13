-- HEI v1.0: two corrections to public copy seeded by scripts/setup-hei-v1.mjs (fixed there too).
-- Both rows render on /hei/v1, the published framework page.
--
-- Run by hand: psql "$DATABASE_URL" -f db/hei-v1-copy-fixes.sql, or paste into the SQL editor.
-- Each UPDATE only matches while the row still holds the seeded text, so a later edit made in
-- /admin/hei is left alone, and running it twice changes nothing. Expect "UPDATE 1" (or "UPDATE 0"
-- if the row was already edited) for each.

-- 1. The Student Wellbeing blurb opened with a national suicide count for 2024 and no source. The
--    framework page is a published methodology; a figure goes back on it only with its citation.
UPDATE hei_metrics
   SET blurb = 'Student distress is not a wellness footnote. It is the failure mode of an education that produces credentials without humans.'
 WHERE id = 'wellbeing'
   AND methodology_version = 'v1.0'
   AND blurb LIKE '14,488 student suicides%';

-- 2. The retraction-rate aspect described institutions ranked by another ranking framework as
--    "a known problem". Public pages name no other ranking.
UPDATE hei_aspects
   SET description = 'Institutions with high retraction rates lose points proportional to retraction frequency.'
 WHERE id = 'ri_retraction_rate'
   AND description LIKE '%NIRF institutions%';

-- 3. The seed wrote the apostrophe in three Wellbeing aspects as the six characters \u2019, so the
--    page printed "institution\u2019s walls". '\u2019' below is those six characters (standard
--    strings); E'\u2019' is the apostrophe itself. Only rows that contain the sequence change.
UPDATE hei_aspects
   SET description = replace(description, '\u2019', E'\u2019'),
       measurement_notes = replace(measurement_notes, '\u2019', E'\u2019')
 WHERE position('\u2019' in coalesce(description, '') || coalesce(measurement_notes, '')) > 0;
