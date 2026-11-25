-- Settings store: every non-secret knob that used to be an environment
-- variable. Only values that differ from the registry default are stored
-- (src/utils/settings/registry.ts); SettingChange keeps the history. Writers
-- NOTIFY bot_settings_changed so the running bot reloads immediately.

-- CreateEnum
CREATE TYPE "SettingChangeSource" AS ENUM ('cli', 'dashboard', 'import');

-- CreateTable
CREATE TABLE "Setting" (
    "key" VARCHAR NOT NULL,
    "value" JSONB NOT NULL,
    "updatedBy" VARCHAR NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SettingChange" (
    "id" SERIAL NOT NULL,
    "key" VARCHAR NOT NULL,
    "oldValue" JSONB,
    "newValue" JSONB,
    "changedBy" VARCHAR NOT NULL,
    "changedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" "SettingChangeSource" NOT NULL,

    CONSTRAINT "SettingChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SettingChange_key_changedAt_idx" ON "SettingChange"("key", "changedAt");

-- CreateIndex
CREATE INDEX "SettingChange_changedAt_idx" ON "SettingChange"("changedAt");
