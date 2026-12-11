# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # tsc --watch + node --watch on dist/ (Sapphire loads pieces from package.json "main", so it runs compiled output)
npm run build      # TypeScript compile to dist/
npm start          # run compiled output

# Docker (bot + Postgres, migrations auto-applied)
docker compose up -d
docker compose down
```

Type-check via `npm run build`; unit tests (`src/**/*.test.ts`, node:test) run via `npm test`, which compiles with `tsconfig.test.json` into `dist-test/`. Tests are excluded from `dist/` on purpose: Sapphire would load `dist/src/listeners/*.test.js` as a listener piece and run the suite inside the live bot.

To add a new slash command, register it in `src/commands/` following the Sapphire `Command` pattern.

PRs target the `staging` branch (not `main`).

## Commits

Format: `action: description` (e.g. `feat: add debounce tag`, `fix: stale sweep not resetting on reply`, `refactor: unify suggestion engine`).

Always commit with Max as primary author and Claude as co-author:
```
Co-Authored-By: Claude <noreply@anthropic.com>
```

## Architecture

**Framework:** [Sapphire](https://www.sapphirejs.dev) on top of discord.js v14. Sapphire auto-discovers and registers files from:
- `src/commands/` — slash commands
- `src/listeners/` — Discord gateway event handlers
- `src/interaction-handlers/` — button/select-menu/modal interaction handlers

**Entry point:** `src/index.ts` — creates the `SapphireClient` and calls `client.login()`. The presence (`src/utils/presence.ts`) is set on ready by `modmailReady.ts`: a "DM me to message the mods" custom status while modmail is on, the /tag hint otherwise. Intents: Guilds, GuildMessages, GuildMembers, GuildInvites, MessageContent, AutoModerationExecution, DirectMessages (privileged: Message Content, Server Members; no Presence). Partials: GuildMember, User, Message, Channel. The message cache is capped at 200/channel and swept so nothing outlives 24h (PRIVACY.md promise; the message log depends on it).

**Configuration:** secrets (`BOT_TOKEN`, `DATABASE_URL`) come from the environment (`src/utils/env.ts`); every other setting lives in the database-backed settings store (`src/utils/settings/registry.ts` defines them, `src/utils/config.ts` exposes getters read at use time). Managers change them live with `/settings menu` (UI in `src/utils/settingsPanel.ts`) or `/settings set`; operators with `npm run settings`. Every feature self-disables until configured. A new setting needs an entry in the registry (with `max` for numbers) and a getter.

**Database:** Postgres via Prisma 7 with the `@prisma/adapter-pg` driver adapter; `src/utils/db.ts` exports a Prisma client (or `null` when `DATABASE_URL` is unset). Compose runs Postgres 18 with Percona pg_tde (`docker/postgres/`): tables, indexes and WAL are encrypted at rest, the key lives in the `pgkeys` volume, and column statistics are disabled so no data samples reach the unencrypted catalogs (`src/utils/dbEncryption.ts`, checked and logged at startup). Never leave an unencrypted dump on disk: backups go through `openssl` (RELEASING.md). Modmail and the settings store require the database. Schema: `prisma/schema.prisma`. Retention sweep: `src/utils/retention.ts`.

**Startup check** (`src/utils/startupCheck.ts`): logs missing guild/channel permissions for configured channels (incl. Kick Members, Manage Server). Modmail checks its own channels in `src/listeners/modmailReady.ts`.

**Automod pipeline** (`src/utils/automod/`):
- `signature.ts` — cheap metadata fingerprint per image attachment
- `phash.ts` — content id (SHA-256) and DCT perceptual hash (pHash) via Jimp for every image on a message (up to 10), for exact and near-duplicate matching
- `tracker.ts` — in-memory sliding-window state for burst and cross-channel fan-out detection
- `flood.ts` — short-message flood detector
- `crosspost.ts` — cross-channel question-spam detector (Jaccard similarity + new-member spread)
- `blocklist.ts` — confirmed-spam fingerprint store (in-memory + DB)
- `incidents.ts` — creates `Incident` objects passed to the console
- `console.ts` — builds moderator alert embeds with action buttons (image alerts: Scam / Spam / Ban / Time out / Delete / Not spam; flood and cross-post alerts: Time out / Delete / Ban / Not spam) and the pinned button guide
- `raidAlerts.ts` — one alert per raid: later incidents for the same image merge into the open alert, which is edited (rate-limited); its buttons keep the first incident id
- `keywords.ts` — OCR scam keywords: seeds, words learned from Confirm scam (with a per-image record so Not spam can unlearn them), and a block list
- `imageCommands.ts` — `/automod keywords ...` and `/automod guide` (wired into `src/commands/automod.ts`)
- `joinRaid.ts` — join-wave detection (+ optional minimum account age, checked in `memberAdd.ts`); a wave ends when the join rate drops under the trigger, goes quiet, is dismissed, or after 15 minutes; buttons in `src/interaction-handlers/joinRaid.ts` (raise/restore verification level, kick wave, dismiss)

Scam and Ban buttons ask for a second click (`automod:yes-<action>:<incident>:<alert message>`), handled in `src/interaction-handlers/spamModeration.ts`.

The whole pipeline is triggered in `src/listeners/messageCreate.ts`. The three detectors (image, flood, crosspost) run independently on each message. The image detector itself lives in `imagePipeline.ts` (`runImageAutomod`), shared with `src/listeners/automodImageEdit.ts`, which re-checks a message when an edit (or a late link unfurl) adds images; tracker records are keyed by message id so a re-check replaces, not doubles, them. "Images" are uploads plus unfurled image links (`signature.ts` `ImageRef`/`embedImage`, fetched only via Discord's media proxy), including forwards.

Every new alert in the mod log goes through `alertPing.ts` `withAlertPing` (`@here`, setting `logs.modAlertPing`); edits to an open alert never re-ping.

**Automod text rules** (`src/utils/automod/rules/`, the YAGPDB replacement): `evaluate.ts` runs the rules (composite Spam: phishing/lookalike links, foreign invites, masked links, duplicates, denylist, invite in a member name, optionally Discord AutoMod hits; then banned words, mass mentions, Zalgo, and opt-in caps/emoji). Only Spam records violations; `violations.ts` counts them (one per user per minute, 3 in 48h → kick, mirrored to `ModerationAction`). Hits marked `alertOnly` (masked link between two ordinary sites, invite Discord couldn't resolve) only alert. `domains.ts` holds same-owner groups for masked links, shared-hosting suffixes and the protected official domains no denylist or phishing list may block. Rules see forwarded message text too (`run.ts` `ruleText`). `enforce.ts` applies actions. Listeners: `automodRules.ts`, `automodRulesEdit.ts`, `automodDiscordAction.ts`, `automodJoinName.ts`, `automodNameChange.ts`, `automodUserNameChange.ts`. Lists (`AutomodFilter` table, `automod/filters.ts`) are edited with `/automod`; alert buttons in `automodRuleModeration.ts` (Ban asks to confirm).

**Moderation** (`src/utils/moderation/`): helpers for `/warn /warnings /delwarn /clearwarnings /reason /timeout (/mute) /untimeout (/unmute) /kick /ban /unban /purge` — `actions.ts` (permission/target checks, DM, record, mod-action log post), `outcome.ts` (member lookups, partial-failure notes), `hierarchy.ts` (rank checks), `escalation.ts` (warn → timeout), `store.ts` (history/warning queries), `duration.ts`, `purge.ts`, `tempBans.ts` + `tempBanSweep.ts` (temporary bans), `reasonEdit.ts` (/reason), `nativeActions.ts` (records bans/kicks/timeouts done in Discord's UI, via `src/listeners/auditLogModeration.ts`). Actions post to the mod-action log channel (falls back to the mod log).

**Logs** (`src/utils/modlog/` — not `utils/logs/`, which `.gitignore`'s `logs` pattern hides): `messageLog.ts` (edit/delete/bulk-delete, listeners `messageUpdate/messageDelete/messageDeleteBulk.ts`) and `memberLog.ts` (nickname/role/name/timeout, listeners `guildMemberUpdate.ts`, `userUpdate.ts`).

**Modmail** (`src/utils/modmail/`): `service.ts` is the transport-agnostic core (open/relay/close tickets) and `hooks.ts` a typed event hub, both meant to back a future dashboard; `dmFlow.ts` handles DMs (listeners `modmailDm.ts`, `modmailDmEdit.ts`); commands `reply areply note snippet close block unblock contact`; buttons/modals in `src/interaction-handlers/modmail*.ts`; scheduled closes in `sweep.ts`. Tickets are private threads (text channel) or forum posts.

**Tags** (`src/utils/tags.ts`): A `Record<string, Tag>` map. Each entry has optional `embeds`, `components`, `content` (string or `(user?) => string`), `botCommandsOnly`, and `suggest` (a `{ pattern: RegExp, prompt: string }` for keyword auto-suggestion). To add a tag: add it to `tags.ts` and add a choice in `src/commands/tag.ts`.

**Help-channel workflow:** Configured via `help.channelIds` (forum or text channels). New help threads get a "Mark Solved" button (`src/listeners/threadCreate.ts`), auto-needinfo if thin (`src/utils/helpPosts.ts`), and are tracked by the stale-post sweep (`src/utils/staleHelpSweep.ts`). The `/solved` command and `solvedButton` interaction handler prefix the thread title with a checkmark and archive it (no forum tags are applied).

## Access levels

Role based, in `src/utils/roles.ts` (`levelOf`, `isHelper`/`isModerator`/...; interactions via `src/utils/interactionRoles.ts` `requireLevel`). Levels: trusted < knowledgeable < helper < moderator < manager (`roles.*RoleIds`). Helpers manage messages; moderators act on members and run modmail; managers configure the bot. Owner/Administrator = manager; an unset level falls back to a Discord permission (Manage Messages / Ban Members / Manage Server). Never gate a staff feature on a raw Discord permission: use a level.

## Helper-assist suite

- Keyword → tag auto-suggest (`src/listeners/tagSuggest.ts`, triggers co-located as `suggest` in `tags.ts`), unformatted-code nudge, opt-in "just ask" nudge; Trusted members and up exempt (`isTrusted`), per-user cooldown, `suggest.ignoreChannelIds`.
- "Request more info" message context-menu (`src/commands/requestInfo.ts`).
- Solve workflow (`/solved`, Mark Solved button, shared `src/utils/solveThread.ts`), auto-needinfo on thin posts, stale-post nudge/auto-archive (`staleHelpSweep.ts`, 72h/168h), `/openposts`. Help channels may be forum or text channels.
- Help assistants (`src/utils/helpAssist/`, settings `help.decoder.*`, `help.similar.*`, `help.imageTips.*`): error decoder table (`errorDecoder.ts`, pure, add entries only when sure), "Explain error" context menu (`src/commands/explainError.ts`), similar solved posts (`similarPosts.ts` TF-IDF, `similarIndex.ts` in-memory index of archived solved threads, refreshed at most every 30 min), image tips (`imageCheck.ts` blur metric + error-screenshot OCR). Only for the asker in help threads, never Trusted and up, once per thread (in-memory `ThreadMemo` in `assist.ts`). The opening post's results fold into the Mark Solved message (`threadCreate.ts`); later asker messages go through `src/listeners/helpAssist.ts`. `tagSuggest` stays quiet when the decoder covers a message.

## Calculators

`/calc` (`src/commands/calc.ts`) only maps options; all math lives in pure, unit-tested modules in `src/utils/calc/`. Each returns a `CalcReply` (inputs, bold result lines, details, one-line formula, notes) that `calc/embed.ts` renders; bad input throws `CalcError`, shown ephemerally. Numbers go through `si.ts` `parseQuantity` (SI suffixes, `4k7`-style codes, optional unit). `expression.ts` is a hand-written tokenizer and recursive-descent parser: never use eval/Function/vm, and look names up with `Object.hasOwn`. The command's option text is close to Discord's per-command size limit (about 3.8k of 4k characters): prefer autocomplete over long choice lists.

## Testing a full setup

`scripts/setup-test-server.mjs` creates every feature's channels in a test server (bot needs Administrator there) and writes their IDs to `.env`. Refuses to run against the Arduino server.
