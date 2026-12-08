-- Athena — repeating to-dos (lib/todo-repeat.ts). Additive only. Safe to run twice.
-- Mirrored at db/schema.sql.
--
-- `repeat`: how often it comes back, with the same words as a reminder's repeat. Plain, like priority:
--   it says nothing about what the to-do is.
-- `repeat_every`: every how many days, weeks, months or years (1 to 99).
-- `repeat_days`: a weekly one's days of the week ('mon' to 'sun'); null for its due date's own day.
-- `repeat_last_day`: a monthly one falls on the last day of the month.
-- `repeat_day`: the day of the month a monthly or yearly series comes back to, so the 31st stays the 31st.
-- `repeat_of`: the to-do this one follows on from. Ticking a repeating to-do off adds the next one;
--   reopening the done one takes the next one back while it's unchanged.
ALTER TABLE commitments ADD COLUMN IF NOT EXISTS repeat TEXT NOT NULL DEFAULT 'none';
ALTER TABLE commitments DROP CONSTRAINT IF EXISTS commitments_repeat_check;
ALTER TABLE commitments ADD CONSTRAINT commitments_repeat_check CHECK (repeat IN ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'));
ALTER TABLE commitments ADD COLUMN IF NOT EXISTS repeat_every SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE commitments DROP CONSTRAINT IF EXISTS commitments_repeat_every_check;
ALTER TABLE commitments ADD CONSTRAINT commitments_repeat_every_check CHECK (repeat_every BETWEEN 1 AND 99);
ALTER TABLE commitments ADD COLUMN IF NOT EXISTS repeat_days TEXT[];
ALTER TABLE commitments DROP CONSTRAINT IF EXISTS commitments_repeat_days_check;
ALTER TABLE commitments ADD CONSTRAINT commitments_repeat_days_check CHECK (
  repeat_days IS NULL OR (cardinality(repeat_days) BETWEEN 1 AND 7 AND repeat_days <@ ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']::text[])
);
ALTER TABLE commitments ADD COLUMN IF NOT EXISTS repeat_last_day BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE commitments ADD COLUMN IF NOT EXISTS repeat_day SMALLINT;
ALTER TABLE commitments DROP CONSTRAINT IF EXISTS commitments_repeat_day_check;
ALTER TABLE commitments ADD CONSTRAINT commitments_repeat_day_check CHECK (repeat_day IS NULL OR repeat_day BETWEEN 1 AND 31);
ALTER TABLE commitments ADD COLUMN IF NOT EXISTS repeat_of UUID REFERENCES commitments(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS commitments_repeat_of_idx ON commitments (repeat_of) WHERE repeat_of IS NOT NULL;
