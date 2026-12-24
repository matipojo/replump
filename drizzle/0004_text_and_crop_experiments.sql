INSERT INTO research_settings (singleton, enabled_mask) VALUES (1, 13)
ON CONFLICT(singleton) DO NOTHING;

WITH legacy_defaults (id, options) AS (
  VALUES
    ('recipe', '{"thumbnailBytes":5000,"includeDescription":true,"preset":"full","customPrompt":"","includeReferences":true,"referenceBytes":3000,"referenceCount":6}'),
    ('webp-25', '{"thumbnailBytes":25000,"includeDescription":false,"preset":"short","customPrompt":"","includeReferences":false,"referenceBytes":3000,"referenceCount":6}'),
    ('webp-text-crops', '{"thumbnailBytes":10000,"includeDescription":true,"preset":"short","customPrompt":"","includeReferences":true,"referenceBytes":3000,"referenceCount":6}')
), legacy_options AS (
  SELECT id, COALESCE(json_extract(method_options, '$."' || id || '"'), options) AS options
  FROM research_settings CROSS JOIN legacy_defaults
  WHERE singleton = 1
), legacy_experiments AS (
  SELECT json_object(
    'id', id,
    'name', CASE WHEN id = 'recipe' THEN 'RePlump recipe' ELSE
      printf('%g KB WebP', json_extract(options, '$.thumbnailBytes') / 1000.0) ||
      CASE WHEN json_extract(options, '$.includeDescription') THEN
        CASE json_extract(options, '$.preset')
          WHEN 'text' THEN ' + text'
          WHEN 'custom' THEN ' + custom description'
          ELSE ' + description'
        END
      ELSE '' END ||
      CASE WHEN json_extract(options, '$.includeReferences') THEN
        printf(' + %g KB crops', json_extract(options, '$.referenceBytes') / 1000.0)
      ELSE '' END
    END,
    'enabled', json('false'),
    'options', json(options)
  ) AS experiment
  FROM legacy_options
), comparison (id, name, includes_text, includes_crops) AS (
  VALUES
    ('signage-10k-webp', '10 KB WebP only', 0, 0),
    ('signage-10k-text', '10 KB WebP + text transcription', 1, 0),
    ('signage-10k-crops', '10 KB WebP + reference crops', 0, 1),
    ('signage-10k-text-crops', '10 KB WebP + text transcription + reference crops', 1, 1)
), comparison_experiments AS (
  SELECT json_object('id', id, 'name', name, 'enabled', json('true'), 'options', json_object(
    'thumbnailBytes', 10000,
    'includeDescription', json(CASE WHEN includes_text THEN 'true' ELSE 'false' END),
    'preset', 'text',
    'customPrompt', '',
    'includeReferences', json(CASE WHEN includes_crops THEN 'true' ELSE 'false' END),
    'referenceBytes', 3000,
    'referenceCount', 6
  )) AS experiment
  FROM comparison
)
UPDATE research_settings
SET experiment_list = (
  SELECT json_group_array(json(experiment)) FROM (
    SELECT experiment FROM comparison_experiments
    UNION ALL
    SELECT experiment FROM legacy_experiments
  )
)
WHERE singleton = 1 AND experiment_list IS NULL;
