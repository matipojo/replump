CREATE TABLE research_settings (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  enabled_mask INTEGER NOT NULL CHECK (enabled_mask BETWEEN 0 AND 15)
);
