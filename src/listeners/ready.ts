import { Events, Listener } from '@sapphire/framework';
import type { Client } from 'discord.js';
import { initDatabase } from '../utils/db';
import { blocklistSize, loadBlocklist } from '../utils/automod/blocklist';
import { loadKeywords } from '../utils/automod/keywords';
import { loadAutomodRules } from '../utils/automod/rules/run';
import { learningModeActive } from '../utils/automod/learning';
import { warmOcr } from '../utils/automod/ocr';
import { markAutomodReady } from '../utils/automod/state';
import { seedInviteCache } from '../utils/inviteCache';
import { startStaleHelpSweep } from '../utils/staleHelpSweep';
import { refreshSimilarIndex } from '../utils/helpAssist/similarIndex';
import { runStartupCheck, watchSettingsForStartupCheck } from '../utils/startupCheck';
import { onSettingChange } from '../utils/settings/store';
import { startRetentionSweep } from '../utils/retention';
import { startTempBanSweep } from '../utils/moderation/tempBanSweep';
import { initSticky } from '../utils/stickyRunner';
import { config, BUILD_DATE, BUILD_SHA, automodConfig } from '../utils/config';

export class ReadyListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, once: true, event: Events.ClientReady });
  }

  public async run(client: Client<true>) {
    const { username, id, discriminator } = client.user;
    this.container.logger.info(
      `Logged in as ${username}#${discriminator} (${id})`
    );
    this.container.logger.info(`Build: ${BUILD_SHA} (built ${BUILD_DATE})`);

    // Log misconfiguration (wrong guild, missing channels/permissions) loudly.
    await runStartupCheck(client).catch((error) =>
      this.container.logger.error('Startup check failed to run:', error)
    );
    // Connect persistence if configured; the bot runs in-memory otherwise.
    await initDatabase();
    // Enforce the retention periods promised in PRIVACY.md.
    startRetentionSweep();
    // Warm the automod blocklist from the database (no-op without one).
    await loadBlocklist();
    // Load learned scam keywords from the database (no-op without one).
    await loadKeywords();
    // Text automod rules: staff lists, recent violations, optional phishing list.
    await loadAutomodRules();
    // Only now may the image automod run (see automod/state.ts).
    markAutomodReady();
    this.logAutomodStatus();
    // Pre-initialize the OCR worker (model download) off the message path.
    void warmOcr();
    // Seed the invite-use cache so join logging can attribute the source.
    await this.fillInviteCache(client);
    // Begin nudging/auto-archiving stale help posts (no-op unless configured).
    startStaleHelpSweep(client);
    // Build the similar-solved-posts index in the background; threadCreate
    // refreshes it lazily (at most every 30 min) after that.
    void refreshSimilarIndex(client);
    // Lift expired temporary bans (no-op without a database).
    startTempBanSweep(client);
    void initSticky(client).catch((error) => this.container.logger.warn('Sticky: startup failed:', error));
    this.watchSettings(client);
  }

  /** React to live settings changes that need more than a fresh read. */
  private watchSettings(client: Client<true>): void {
    // A bad channel id or missing permission shows up in the logs right away.
    watchSettingsForStartupCheck(client);
    onSettingChange('logs.modChannelId', () => this.logAutomodStatus());
    onSettingChange('automod.learning', () => this.logAutomodStatus());
    // Join logging switched on: seed the invite cache so sources are attributed.
    onSettingChange('logs.joinLeaveChannelId', (change) => {
      if (!change.oldValue && change.newValue) void this.fillInviteCache(client);
    });
    // A newly enabled OCR warms its worker off the message path.
    onSettingChange('automod.ocr.enabled', (change) => {
      if (change.newValue) void warmOcr();
    });
  }

  /** Surface automod state at startup so a silent misconfiguration is visible. */
  private logAutomodStatus(): void {
    if (!config.modLogChannelId) {
      this.container.logger.warn(
        'Automod: logs.modChannelId is not set — ALL spam detection is disabled and no alerts will be posted.'
      );
      return;
    }
    if (learningModeActive()) {
      const coverage = automodConfig.learningCatchAll
        ? 'EVERY image message is posted to the mod log (catch-all enabled)'
        : 'every image with any suspicion signal is posted to the mod log';
      this.container.logger.info(
        `Automod: learning mode ACTIVE (blocklist ${blocklistSize()}/${automodConfig.learningCorpusTarget} confirmed fingerprints, mode=${automodConfig.learningMode}) — ${coverage} for training.`
      );
    } else {
      this.container.logger.info(
        `Automod: learning mode inactive (blocklist ${blocklistSize()} fingerprint(s), mode=${automodConfig.learningMode}) — normal confidence gating applies.`
      );
    }
  }

  private async fillInviteCache(client: Client<true>): Promise<void> {
    // Only needed when join logging is enabled; fetching invites requires the
    // Manage Server permission, so failures are non-fatal.
    if (!config.joinLeaveLogChannelId) return;
    const guild = await client.guilds.fetch(config.serverId).catch(() => null);
    if (!guild) return;
    try {
      const invites = await guild.invites.fetch();
      seedInviteCache(invites.values());
      this.container.logger.info(`Invite cache filled (${invites.size} invites).`);
    } catch (error) {
      this.container.logger.warn(
        'Could not fetch invites for join tracking (missing Manage Server permission?):',
        error
      );
    }
  }
}
