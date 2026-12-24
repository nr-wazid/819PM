UPDATE "preset"
SET "defaults" = jsonb_set(
  "defaults",
  '{paths}',
  '["catalog.menu","catalog.admin","website.editor","website.releases"]'::jsonb,
  true
)
WHERE "key" = 'cafe' AND "number" = 1 AND NOT ("defaults" ? 'paths');
