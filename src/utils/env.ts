import { config as loadDotenv } from 'dotenv';

// Quiet: dotenv 17 otherwise prints a banner, which would pollute CLI output.
loadDotenv({ quiet: true });

/**
 * The only values still read from the environment: secrets and build stamps.
 * Every other knob is a setting (src/utils/settings/registry.ts), stored in
 * the database and editable live with `npm run settings`.
 *
 * Kept free of Sapphire/discord.js imports so the settings CLI can use it.
 */

/** docker-compose passes unset variables through as "" (`FOO: ${FOO:-}`): treat blank as unset. */
const set = (value: string | undefined): string | undefined => (value?.trim() ? value.trim() : undefined);

/** Discord bot token. Required by the bot (checked in src/index.ts), not by the CLI. */
export const BOT_TOKEN = set(process.env.BOT_TOKEN) ?? '';

/**
 * Postgres connection string. Optional: without it the bot runs in-memory on
 * default settings (the settings CLI needs it).
 */
export const DATABASE_URL = set(process.env.DATABASE_URL) ?? '';

/**
 * Build identity baked into the Docker image (Dockerfile ARG -> ENV). Set by
 * the deploy step via compose build args; 'unknown' for local/dev runs.
 */
export const BUILD_SHA = set(process.env.GIT_SHA) ?? 'unknown';
export const BUILD_DATE = set(process.env.BUILD_DATE) ?? 'unknown';
