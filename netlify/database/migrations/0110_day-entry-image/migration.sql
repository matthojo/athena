-- Athena — a Days entry's own cover address (lib/art.ts, lib/capabilities/plays.ts).
--
-- A source that sends a cover with each item (Xbox's title image,
-- RetroAchievements' box art) writes its address here, and the art finder
-- fetches it from the hosts that source lists for covers. Null when the
-- source sent none (older rows, most sources). Sealed like the entry's other
-- text (lib/encryption.ts).
--
-- Additive only. Numbered after main's 0109. Mirrored at db/schema.sql.

ALTER TABLE day_entries ADD COLUMN IF NOT EXISTS image TEXT;
