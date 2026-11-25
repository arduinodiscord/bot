import { setSettingsForTests } from '../utils/settings/store';

/**
 * Settings for the automod simulation tests. Settings are read live, so
 * import order no longer matters; this module only fixes the values.
 */
export const SIM_GUILD_ID = '100000000000000001';
export const SIM_MOD_LOG_ID = '100000000000000002';

// In-memory only: no Postgres.
delete process.env.DATABASE_URL;

/** Apply the simulation's settings (also re-applied by tests that reset the store). */
export function applySimSettings(): void {
  setSettingsForTests({
    'core.serverId': SIM_GUILD_ID,
    'logs.modChannelId': SIM_MOD_LOG_ID,
    // Matches production: low-confidence alerts are posted, not suppressed.
    'automod.score.logLowConfidence': true,
    // No tesseract in tests; the keyword/OCR-link signals read ''.
    'automod.ocr.enabled': false,
  });
}

applySimSettings();
