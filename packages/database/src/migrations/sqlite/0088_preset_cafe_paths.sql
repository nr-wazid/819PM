UPDATE `preset`
SET `defaults` = json_set(
  `defaults`,
  '$.paths',
  json('["catalog.menu","catalog.admin","website.editor","website.releases"]')
)
WHERE `key` = 'cafe' AND `number` = 1 AND json_extract(`defaults`, '$.paths') IS NULL;
