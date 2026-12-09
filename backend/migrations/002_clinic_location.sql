-- Backward-compatible: only adds nullable columns and indexes. Existing clinics keep working (location stays empty until set).
ALTER TABLE clinics
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS district text,
  ADD COLUMN IF NOT EXISTS pin_code text CHECK (pin_code IS NULL OR pin_code ~ '^[1-9][0-9]{5}$'),
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'India';
CREATE INDEX IF NOT EXISTS clinics_location_idx ON clinics (state, lower(city), lower(name)) WHERE status = 'active';
