-- Changes made with the /settings slash command are recorded with source
-- 'discord' and the Discord user id as changedBy.
ALTER TYPE "SettingChangeSource" ADD VALUE IF NOT EXISTS 'discord';
