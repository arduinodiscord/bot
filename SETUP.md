# Setup Guide

Step-by-step deployment on a Dockge server.

---

## 1. Create the Discord application

1. Go to [discord.com/developers/applications](https://discord.com/developers/applications) → **New Application**.
2. Name it (e.g. *Arduino Bot*) → **Create**.
3. In the left sidebar → **Bot**:
   - Click **Reset Token** → copy it. This is your `BOT_TOKEN`. Keep it secret.
   - Under **Privileged Gateway Intents**, enable **only** these two:
     - **Server Members Intent** (join/leave and member-update logs, join-raid detection, new-member detection)
     - **Message Content Intent** (tag suggestions, automod, the message edit/delete log, help-post detection)
   - Leave **Presence Intent** off — the bot does not use it.
   - The bot also uses the non-privileged **Auto Moderation Execution** (Discord AutoMod hits can feed the automod Spam rule; off by default), **Direct Messages** (modmail) and **Guild Moderation** (audit log events, so bans, kicks and timeouts done with Discord's own tools are recorded) intents; these need no toggle.
4. In the left sidebar → **OAuth2 → URL Generator**:
   - Scopes: `bot`, `applications.commands`
   - Bot permissions:
     - `View Channels`, `Read Message History` (stale-post sweep, `/purge`, modmail threads)
     - `Send Messages`, `Send Messages in Threads`, `Embed Links`
     - `Attach Files` (alert evidence images, bulk-delete and modmail transcripts, modmail attachments)
     - `Add Reactions` (not strictly needed today: modmail's ✅/❌ delivery reactions are in DMs, which need no server permission)
     - `Manage Messages` (automod deletes, `/purge`, crosspost publishing)
     - `Manage Threads` (solve / stale-post archiving, locking and archiving modmail tickets, seeing private ticket threads)
     - `Create Private Threads` (modmail tickets in a text channel)
     - `Moderate Members` (timeouts), `Kick Members` (`/kick`, spam-violation and join-raid kicks), `Ban Members` (`/ban`, `/unban`, console ban buttons)
     - `Manage Server` (invite lookup for join-source tracking, Discord AutoMod events, raising the verification level during a join raid)
     - `Manage Roles` (the role-select buttons add/remove opt-in roles)
     - `View Audit Log` (records bans, kicks and timeouts done with Discord's own tools in `/warnings` and the mod-action log)
   - Copy the generated URL, paste it in a browser, and invite the bot to your server.
   - Drag the bot's role **above** the member roles it must be able to time out, kick or ban, and above the opt-in roles it toggles.

   Instead of the URL generator you can fill in this template (Application ID is on the app's **General Information** page). `1460557442278` is exactly the permission list above:

   ```
   https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=1460557442278
   ```

   Re-inviting an already-present bot with this URL updates its managed role's permissions without kicking it.

---

## 2. Collect your Discord IDs

Enable Developer Mode: **User Settings → Advanced → Developer Mode**. You can then right-click any server, channel, role, or message to **Copy ID**.

Gather the IDs you need for the features you want to use:

| What to copy | Used for |
|---|---|
| Server (guild) ID | `SERVER_ID` |
| Bot commands channel | `BOT_COMMANDS_CHANNEL_ID` |
| Mod-log channel | `MOD_LOG_CHANNEL_ID` (enables automod console) |
| Help channel(s) | `HELP_CHANNEL_IDS` (comma-separated; forum or text) |
| Join/leave log channel | `JOIN_LEAVE_LOG_CHANNEL_ID` |
| Announcement channels | `CROSSPOST_CHANNEL_IDS` (comma-separated) |
| Crosspost log channel | `CROSSPOST_LOG_CHANNEL_ID` |
| Role-select message | `ROLE_SELECT_MESSAGE_ID` |
| Events role | `EVENT_NOTIFS_ROLE_ID` |
| Server-updates role | `SERVER_UPDATE_NOTIFS_ROLE_ID` |
| Mod / immune roles | `AUTOMOD_IMMUNE_ROLE_IDS` (comma-separated) |

You only need the IDs for features you intend to use. Features self-disable when their ID is left blank.

Newer features (mod-action log, message log, member log, modmail) also take a channel ID each; [`.env.example`](.env.example) lists the current variables. Configuration is moving to a live-updatable settings store, and its setup details will follow with it.

### Staff channels

Create these as private staff channels (hidden from `@everyone`) for the features you use, and make sure the bot's role can see them:

| Channel | What lands there | Bot needs |
|---|---|---|
| Mod log (automod console) | Automod and join-raid alerts with action buttons | View, Send, Embed Links, Attach Files, Pin Messages (for `/automod guide`) |
| Mod-action log | Every moderation-command action (falls back to the mod log) | View, Send, Embed Links |
| Message log | Message edits, deletes and bulk deletes (`.txt` transcript) | View, Send, Embed Links, Attach Files |
| Member log | Nickname, role, name and timeout changes (falls back to the join/leave log) | View, Send, Embed Links |
| Modmail | One private thread per ticket (text channel) or one post per ticket (forum; tags named `Open`/`Closed` are applied if present) | View, Send, Send in Threads, Embed Links, Attach Files, Read History, Manage Threads, Create Private Threads (text channel) |
| Modmail log | Closed tickets with a `.txt` transcript | View, Send, Embed Links, Attach Files |

Modmail needs the database (Postgres). Modmail is for moderators (see Roles below).

### Test server

To try everything in a throwaway server, invite a dev copy of the bot with **Administrator**, put its `BOT_TOKEN` and the test server's `SERVER_ID` in `.env`, and run:

```bash
node scripts/setup-test-server.mjs
```

It creates a `bot-test` category with the log, modmail, bot-commands and help (forum) channels (staff ones hidden from `@everyone`) and writes their IDs into `.env`. It is safe to re-run (channels are reused by name) and refuses to run against the Arduino server.

> **Arduino deployment:** set `SERVER_ID`, `BOT_COMMANDS_CHANNEL_ID` and `MOD_LOG_CHANNEL_ID` explicitly in `.env`. `SERVER_ID` and `BOT_COMMANDS_CHANNEL_ID` default to the official Arduino server, but if `SERVER_ID` doesn't match the guild the bot is in, automod, tags, suggestions and help features silently do nothing. Without `MOD_LOG_CHANNEL_ID`, all spam detection is off.

---

## 3. Get the code onto your server

SSH into your Dockge host and clone the repo into Dockge's stacks directory:

```bash
cd /opt/stacks
git clone https://github.com/arduinodiscord/bot.git arduino-bot
cd arduino-bot
git checkout v1.2.3          # production: a release tag (see RELEASING.md)
```

Production runs a **release tag** (`vX.Y.Z`, tagged on `main`). A staging/test deploy may check out a branch or a specific commit SHA instead; either way, the `Build: <sha>` line in the startup log tells you exactly which commit is running.

> Dockge looks for compose files inside `/opt/stacks/<stack-name>/`. Cloning there means Dockge can pick up the stack automatically.

> ⚠️ **This directory is the stack.** Compose names the project after the directory, and the database lives in the volume `<directory>_pgdata` (here `arduino-bot_pgdata`). Always deploy and update from this same directory. Moving/renaming it, or creating a new stack by pasting `docker-compose.yml` into Dockge's **+ Compose** editor, gives you a stack with **no build context** (no Dockerfile or source, so the build fails) and a **new, empty database** (the blocklist and moderation history appear to vanish).

---

## 4. Create your `.env` file

```bash
cp .env.example .env
nano .env                    # or use your editor of choice
```

Fill in at minimum:

```dotenv
BOT_TOKEN=your_token_here
SERVER_ID=...
BOT_COMMANDS_CHANNEL_ID=...
MOD_LOG_CHANNEL_ID=...
```

Then add the IDs and enable the features you want (see section 2 and the full reference below).

---

## 5. Deploy

Build and start from a shell in the stack directory. Dockge's **Deploy**/**Update** buttons are not a reliable way to rebuild: they reuse an existing `arduino-bot-bot` image, so after a `git checkout` the old code keeps running.

```bash
cd /opt/stacks/arduino-bot

# Build identity, baked into the image and logged at startup (else "Build: unknown").
export GIT_SHA=$(git rev-parse --short HEAD)
export BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)

docker compose up -d --build
docker compose logs -f --tail=100 bot
```

`docker compose` reads `.env` from the same directory. On startup it:
- builds the bot image (a minute or two the first time),
- starts Postgres,
- runs `prisma migrate deploy` to create/upgrade the database schema,
- starts the bot.

The stack then shows up in Dockge (use **Scan** if it doesn't), which is fine for viewing logs and stopping/starting. For deploying new code, repeat the commands above (full procedure with backups: [RELEASING.md](RELEASING.md)).

You should see:
```
Logged in as Arduino Bot#0000 (...)
Build: <sha> (built <date>)
Startup check: OK (guild Arduino, all configured channels and permissions present).
Database connection success
Database: encrypted at rest (pg_tde; 44 tables and indexes, WAL included)
Automod: loaded 0 signature(s) and 0 perceptual hash(es) from the blocklist (...)
Automod: learning mode ACTIVE (...)
```

The **startup check** verifies the configuration against the live server and logs every problem it finds. The bot keeps running either way, so read it:

- `Startup check: OK (...)` — the guild, configured channels and permissions all line up.
- `Startup check: bot is not in SERVER_ID=...` (error) — wrong `SERVER_ID`; the log lists the guilds the bot *is* in. Nearly every feature is inert until fixed.
- `Startup check: <VAR> <id> not found in <guild>` — a configured channel ID is wrong or the bot can't see it.
- `Startup check: <VAR> #channel: missing ...` / `help channel #...: missing ...` — the bot lacks a channel permission there.
- `Startup check: automod guild permissions missing: ...` — Manage Messages / Moderate Members / Ban Members / Kick Members / Manage Server not granted.
- `Startup check: missing ViewAuditLog: ...` — the bot can't read the audit log, so bans, kicks and timeouts done with Discord's own tools are not recorded.
- `Startup check: bot's highest role (...) is at the bottom of the role list` — move the bot's role up so it can time out/kick/ban.
- `Automod: MOD_LOG_CHANNEL_ID is not set — ALL spam detection is disabled` — set it.
- `Modmail: ...` — modmail logs whether it is enabled (it needs its channel **and** the database) and any missing permission in the modmail and modmail-log channels.

The mod-action, message and member log channels are checked the same way when set.

---

## 6. Verify it's working

**Slash commands registered?**
Type `/` in your server — the bot's commands should appear:

| Command | Who | What it does |
|---|---|---|
| `/tag` | everyone | Post a canned help answer |
| `/solved [helper]` | thread owner, staff | Mark a help thread solved, credit the helper, archive it |
| `/openposts` | everyone (ephemeral) | Digest of open help posts, oldest-waiting first |
| `/calc` | everyone (public, or ephemeral with `private:true`) | Electronics and Arduino calculators (Ohm's law, resistor and capacitor codes, LED resistor, divider, RC, battery life, ADC, AVR timers and baud error, units, wire gauge, transistor, regulator). Needs no configuration |
| `/ping`, `/about` | everyone | Health check / bot info |
| Moderation: `/warn`, `/warnings`, `/modnote`, `/delwarn`, `/clearwarnings`, `/reason`, `/timeout` (`/mute`), `/untimeout` (`/unmute`) | Moderator | Warnings, case reasons and timeouts, logged to the mod-action log |
| Moderation: `/kick` · `/ban` (optionally temporary), `/unban` · `/purge` | Moderator (`/purge`: Helper) | Remove members, bulk-delete recent messages. Bans, kicks and timeouts done with Discord's own tools are recorded too (needs View Audit Log) |
| `/automod` | Manager | Edit the banned-word list, website denylist and invite allowlist; show rule status. `/automod keywords list/remove/block/unblock` reviews the scam words learned from confirmed images ; `/automod guide` posts and pins the alert button guide in the mod log |
| Modmail: `/reply`, `/areply`, `/note`, `/snippet`, `/close`, `/block`, `/unblock`, `/contact` | Moderator | Answer and manage modmail tickets (inside a ticket thread) |
| `/settings` | Manager | View and change bot settings (see 6b) |
| `/say` | Manager | Send a custom embed as the bot. `description` and field values take a literal `\n` for a line break. `fields` format: `Name::Value \| Name::Value` (e.g. `Rules::Be nice \| Help::Ask in #help`) |
| **Request more info** (message context menu: right-click a message → **Apps**) | Trusted and up (cooldown, except for helpers and up) | Replies to that message with the `needinfo` checklist for its author |
| **Explain error** (message context menu: right-click a message → **Apps**) | everyone | Explains recognised Arduino/ESP errors in the message. Private for members; helpers and up post it as a reply |

**Automod console active?**
Confirm `MOD_LOG_CHANNEL_ID` is set (the bot logs a startup warning if it isn't). Post a test image in two different channels quickly — you should see an alert appear in the mod-log channel within seconds.

> ⚠️ Test with a **non-moderator account**: anyone with Manage Messages (or a role in `AUTOMOD_IMMUNE_ROLE_IDS`) is exempt from all automod inspection, so images posted by staff never trigger alerts.

While the blocklist corpus is still small, **learning mode** is active (see below): any image with at least one suspicion signal — scam keywords read from the image, a link, a burst, a new account — is posted to the mod log so moderators can train the filter with the Confirm/Not-spam buttons.

Run `/automod guide` once: it posts and pins a short guide to the alert buttons in the mod-log channel (alerts themselves only carry short button labels). Run it again after an update to refresh the pinned copy.

How image alerts behave:
- Each alert shows who posted (with account age and join date), the image, the channels with jump links, what the bot already did, and the confidence in plain words.
- When several accounts post the same image, they share **one alert** that keeps updating (for 10 minutes after it is posted, at most one edit every 3 seconds) until a moderator clicks a button. The account buttons on it act on every raid account, up to 25; accounts that posted the image with a real message are listed but not acted on.
- **Scam** and **Ban** ask for a second click before acting. Message-flooding and cross-posting alerts only have Time out, Delete messages, Ban and Not spam (dismiss).
- **Not spam** on an image that was confirmed as a scam also takes back the scam words that confirmation taught. Review learned words with `/automod keywords list`.

**Help-channel features active?**
Open a new thread in a configured help channel. You should see a "Mark Solved" button appear. If you set `HELP_AUTO_NEEDINFO=true` (off by default), a short post with no code/image also gets the needinfo checklist automatically.

**Tag suggestions active?**
Post a message containing `avrdude` or `stk500` in any channel — the bot should reply with a suggestion button.

---

## 6b. Settings

Apart from secrets (`BOT_TOKEN`, `DATABASE_URL`, the Postgres password),
everything is a setting stored in the database. Changes apply within a second,
without a restart (only `core.serverId` needs one). Changing settings needs the
database; without it the bot runs on the defaults.

### `/settings` in Discord

For community managers: members with **Manage Server**, or a role listed in
`roles.managerRoleIds`. Everyone can see the command in the `/` menu; it
refuses anyone else. (It has no default permission so manager-role holders see
it without extra setup. To hide it from everyone else, go to Server Settings →
Integrations → the bot → `/settings`, deny `@everyone` and allow your manager
roles.) All replies are only visible to you.

| Subcommand | What it does |
|---|---|
| `view [category]` | All settings (or one category) with current values. Bold = changed from the default. |
| `get key` | One setting: value, default, allowed values, who changed it last. |
| `set key value` | Change it. Keys and fixed values autocomplete. |
| `reset key` | Back to the default. |
| `history [key]` | The last 20 changes, from Discord and the CLI. |

Values:
- Channels and roles: mention them (`#help`, `@Helper`) or paste ids.
- Lists: separate with commas. `set` replaces the whole list, so include the
  entries you want to keep (`get` shows the current list).
- `none` clears a channel, role or list.
- Times are in the unit in the key name (`...Ms` = milliseconds, `...Hours`,
  `...Days`). Each number has a minimum and maximum; `get` shows them.

Each change is checked first (type, bounds, and a few rules such as score
thresholds high ≥ medium ≥ low), recorded in the history with who made it, and
posted to the mod-action log (`logs.modActionChannelId`, or `logs.modChannelId`).

**CLI only.** These can't be changed from Discord, because a wrong value
could lock everyone out or make the bot fetch an arbitrary address:
- `core.serverId`
- `automod.rules.spam.phishingListUrl` (and any future URL setting)

Settings that grant roles or privileges (every `roles.*` setting and the
role-select roles) can only be changed by members with Manage Server, not by
manager-role holders. `@everyone` is refused in the `roles.*` settings, and
the role-select buttons refuse to hand out any role that carries moderation
or admin permissions.

### The settings menu

`/settings menu` opens a menu: pick a section, then a setting, and change it
with the control that fits (role or channel picker, on/off buttons, a
dropdown, or a short form). Every change shows old and new values and is
posted to the action log. `/settings set key value` does the same by name.

### Roles

Access is role based. The levels, lowest first; each includes the ones below it:

| Setting | Level | What it grants |
|---|---|---|
| `roles.trustedRoleIds` | Trusted | No tag/code suggestions; **Request more info**. |
| `roles.knowledgeableRoleIds` | Knowledgeable | Same as Trusted for now. |
| `roles.helperRoleIds` | Helper | Message management: `/purge`, the alert **Delete messages** button, `/solved` on any post, no cooldowns. Exempt from the text spam checks except dangerous links; images are still checked. |
| `roles.moderatorRoleIds` | Moderator | Member actions: `/warn`, `/timeout`, `/kick`, `/ban`, `/unban`, `/reason`, alert and raid buttons, modmail. Fully exempt from automod. |
| `roles.managerRoleIds` | Manager | `/settings`, `/automod` configuration, `/say`. |

- The server owner and Administrator always count as managers.
- Until a level's roles are set, a Discord permission stands in for it:
  Manage Messages = helper, Ban Members = moderator, Manage Server = manager.
  Set the roles before launch so access follows them.
- Don't list self-assignable roles.
- Staff commands are visible to members with Manage Messages (helpers and up)
  by default; the bot checks the level when they're used. To hide a command
  from helpers, use Server Settings > Integrations.
- The bot itself still needs the Discord permissions to carry actions out
  (Ban Members to ban, and so on).

### The CLI

On the server, inside the bot container:

```bash
docker compose exec bot npm run settings -- list [group]
docker compose exec bot npm run settings -- get <key>
docker compose exec bot npm run settings -- set <key> <value>
docker compose exec bot npm run settings -- unset <key>
docker compose exec bot npm run settings -- history [key]
docker compose exec bot npm run settings -- import-env --file .env --dry-run
```

`import-env` moves an old `.env` into the settings. In id lists, entries that
aren't valid ids are skipped with a warning and the rest are imported.

---

## 7. Updating

Follow [RELEASING.md](RELEASING.md): back up the database, `git checkout` the new release tag **in the same stack directory**, export `GIT_SHA`/`BUILD_DATE`, and run `docker compose up -d --build`. The `prisma migrate deploy` step in the startup command applies any new migrations automatically. Don't rely on Dockge's buttons to pick up new code (see section 5).

---

## 7a. Switching the bot to a different Discord application

For example, promoting from a beta/test application to the production one, or vice versa. The token, the bot user and its managed role all change, so:

1. **Stop the old instance** (`docker compose stop bot` in its stack directory) so two bots never act on the same messages.
2. On the **new** application's **Bot** page, enable the **Server Members** and **Message Content** privileged intents (section 1). Without them the bot logs in but automod, tags and join logging silently see nothing.
3. **Invite** the new bot with the permissions URL from section 1 (`permissions=1460557442278`, `client_id` = the new Application ID).
4. **Recreate channel permission overwrites** for the new bot's role wherever the old bot had them: the mod-log channel (View, Send, Embed Links, Attach Files), the other log and modmail channels (see the staff-channel table in section 2), help channels (View, Send Messages in Threads, Manage Threads), the bot-commands channel, and any private/staff channels it must read. Overwrites are per role, so none carry over.
5. In **Server Settings → Roles**, drag the new bot's role **above** the member roles it must time out/kick/ban and the opt-in roles it toggles.
6. **Kick the old (beta) bot** from the server. Otherwise both sets of slash commands show up in `/` and members pick the wrong one.
7. Put the new `BOT_TOKEN` in `.env` and redeploy (section 5). Messages the old bot posted keep their buttons (role-select message, Mark Solved, mod-log alerts), but those buttons belong to the old application and **stop working**: repost the role-select message (and update `ROLE_SELECT_MESSAGE_ID`), and handle old mod-log alerts manually.
8. **Read the `Startup check:` log line.** `OK` means guild, channels and permissions line up; any warning names the missing channel or permission.

---

## 8. Data retention and logs

The bot enforces the retention periods in [PRIVACY.md](PRIVACY.md) itself: a daily sweep (started at login, `src/utils/retention.ts`) deletes join/leave analytics older than 90 days, moderation-action records older than 365 days, and closed modmail tickets (with their transcripts) after `MODMAIL_RETENTION_DAYS` (default 365). It needs no configuration, but only runs while the bot does.

Container logs contain user and channel IDs, so `docker-compose.yml` rotates the bot's logs with the `json-file` driver (5 files × 10 MB, oldest overwritten). Don't move the bot service to a log driver that archives indefinitely without updating PRIVACY.md.


---

## 8a. Encryption at rest

The database is encrypted at rest. `docker-compose.yml` builds Postgres 18 with Percona's **pg_tde** extension (`docker/postgres/`), and a fresh install sets it up automatically on first start:

- **Encrypted:** every table, its indexes and TOAST data, and the WAL. The bot logs `Database: encrypted at rest (pg_tde; N tables and indexes, WAL included)` at startup, or a warning/error if anything is not covered.
- **Not encrypted:** PostgreSQL's system catalogs (table and column names, sizes). pg_tde does not encrypt those. The one catalog that would hold samples of our data, the planner statistics, is kept empty: column statistics are switched off for every table (migration `20261125050000_no_column_statistics`, re-applied at every start).
- **The key** is in its own volume, `arduino-bot_pgkeys`, separate from the data volume `arduino-bot_pgdata-encrypted`. A copy of the data volume, a disk snapshot or a stolen backup is unreadable without it. It does not protect against someone with root on the running server, who can read both.

**Back up the key off the server, once, right after the first start.** Without it the database cannot be read, ever:

```bash
docker run --rm -v arduino-bot_pgkeys:/keys:ro alpine cat /keys/pg_tde.keyring | base64
```

Store the output in the staff password manager, not on the VPS. To restore it into a new key volume: `base64 -d` it back into `pg_tde.keyring` in that volume, owned by uid 26 with mode 600.

**Backups are encrypted too.** RELEASING.md pipes `pg_dump` through `openssl enc -aes-256-cbc -pbkdf2` with a backup key created once:

```bash
(umask 077; openssl rand -base64 48 > /home/$USER/.arduino-bot-backup.key)
```

Keep a copy of that key in the password manager as well. Never leave an unencrypted `pg_dump` on disk.

**Existing installs** (data in the old unencrypted `arduino-bot_pgdata` volume): follow "One-time upgrade" in [RELEASING.md](RELEASING.md). `scripts/migrate-db-to-encrypted.sh` moves the data, checks every table row for row, and verifies that everything is encrypted. The old volume is left untouched until you remove it.

---

## Environment variable reference

All variables are optional except `BOT_TOKEN`. Leaving a variable blank uses the default shown.

> This reference predates the moderation, log, join-raid, automod-rule and modmail settings; [`.env.example`](.env.example) lists every current variable. Non-secret settings are moving to a live-updatable settings store.

### Core

| Variable | Default | Description |
|---|---|---|
| `BOT_TOKEN` | — | **Required.** Your bot token |
| `SERVER_ID` | `420594746990526466` | Your server's ID — set explicitly (see section 2) |
| `BOT_COMMANDS_CHANNEL_ID` | `451158319361556491` | Channel where bot-command-only tags are allowed |
| `DATABASE_URL` | auto-set by compose | Set automatically by docker-compose; do not override |
| `GIT_SHA` | `unknown` | Build-time only (compose build arg): commit baked into the image and logged at startup. See [RELEASING.md](RELEASING.md) |
| `BUILD_DATE` | `unknown` | Build-time only: build timestamp, logged at startup |

### Automod console

| Variable | Default | Description |
|---|---|---|
| `MOD_LOG_CHANNEL_ID` | *(disabled)* | Channel where automod alerts appear; **required to enable automod** |

### Image-spam automod

| Variable | Default | Description |
|---|---|---|
| `AUTOMOD_BURST_THRESHOLD` | `3` | Image messages from one user within the window to flag a burst |
| `AUTOMOD_BURST_WINDOW_MS` | `60000` | Window for burst counting (ms) |
| `AUTOMOD_NEW_MEMBER_BURST_THRESHOLD` | `2` | Stricter burst threshold for recently-joined members |
| `AUTOMOD_NEW_MEMBER_WINDOW_MS` | `259200000` | How long a member counts as "new" (72h) |
| `AUTOMOD_FANOUT_CHANNELS` | `2` | Distinct channels the same image must appear in to flag fan-out |
| `AUTOMOD_FANOUT_WINDOW_MS` | `120000` | Window for fan-out detection (ms) |
| `AUTOMOD_PHASH_THRESHOLD` | `6` | Max Hamming distance (of 64) for two images to count as the same |
| `AUTOMOD_PHASH_MAX_CONCURRENCY` | `3` | Max simultaneous pHash fetch/decode jobs (raid backpressure) |
| `AUTOMOD_CLUSTER_MIN_USERS` | `2` | Distinct accounts posting the same/near-identical image to flag a coordinated raid |
| `AUTOMOD_CLUSTER_WINDOW_MS` | `120000` | Window for cross-user image clustering (ms) |
| `AUTOMOD_SCORE_HIGH` | `50` | Confidence (0-100) at or above which the bot auto-deletes and times out |
| `AUTOMOD_SCORE_MEDIUM` | `30` | Confidence at or above which an alert is posted (no auto-action) |
| `AUTOMOD_SCORE_LOW` | `15` | Confidence at or above which a hit counts as low-confidence (posted only with `AUTOMOD_LOG_LOW_CONFIDENCE`) |
| `AUTOMOD_TIMEOUT_MS` | `3600000` | Duration of auto-applied or console timeouts (1h) |
| `AUTOMOD_ALERT_COOLDOWN_MS` | `30000` | Minimum gap between alerts for the same user |
| `AUTOMOD_IMMUNE_ROLE_IDS` | *(none)* | Comma-separated role IDs that are never inspected |
| `AUTOMOD_LEARNING_MODE` | `auto` | Ramp-up mode: while active, every image with any nonzero suspicion signal is posted to the mod log (alert-only) so moderators can train the corpus. `auto` retires itself at the corpus target; `on`/`off` force it |
| `AUTOMOD_LEARNING_CORPUS_TARGET` | `20` | Confirmed blocklist fingerprints at which `auto` learning mode switches to normal confidence gating |
| `AUTOMOD_LEARNING_CATCH_ALL` | `false` | Set `true` to post **every** image message (even zero-signal ones) while learning mode is active. Guarantees nothing slips past during training, but is a firehose in a busy server |
| `AUTOMOD_LOG_LOW_CONFIDENCE` | `false` | After learning mode retires, set `true` to keep posting low-confidence hits |

### OCR (scam text in images)

The English Tesseract model ships with the image (`@tesseract.js-data/eng`) and is loaded from disk with no cache; nothing is downloaded at runtime, so OCR works on hosts without outbound access to a CDN.

| Variable | Default | Description |
|---|---|---|
| `OCR_ENABLED` | `true` | Set `false` to disable reading text from images |
| `AUTOMOD_OCR_TIMEOUT_MS` | `5000` | Per-image OCR timeout (ms); on timeout the image is skipped |
| `AUTOMOD_OCR_MAX_CONCURRENCY` | `2` | Max simultaneous OCR jobs |
| `AUTOMOD_OCR_IMAGE_WIDTH` | `640` | Width (px) images are fetched at for OCR — larger reads better but is slower |
| `AUTOMOD_SCAM_KEYWORDS` | *(built-in list)* | Comma-separated keywords that **replace** the built-in seed list |

### Text-flooding automod

| Variable | Default | Description |
|---|---|---|
| `AUTOMOD_FLOOD_ENABLED` | `true` | Set `false` to disable |
| `AUTOMOD_FLOOD_THRESHOLD` | `5` | Short messages in the window to flag flooding |
| `AUTOMOD_FLOOD_WINDOW_MS` | `15000` | Window for flood counting (ms) |
| `AUTOMOD_FLOOD_MAX_CHARS` | `25` | A message is "short" at or below this character count |
| `AUTOMOD_FLOOD_AUTO_TIMEOUT` | `false` | Set `true` to also timeout automatically (default: alert only) |

### Cross-channel question-spam automod

| Variable | Default | Description |
|---|---|---|
| `AUTOMOD_CROSSPOST_ENABLED` | `true` | Set `false` to disable |
| `AUTOMOD_CROSSPOST_CHANNELS` | `2` | Distinct channels for a near-identical message to trigger |
| `AUTOMOD_CROSSPOST_SPREAD_CHANNELS` | `3` | Distinct channels for new-member spread detection |
| `AUTOMOD_CROSSPOST_WINDOW_MS` | `120000` | Detection window (ms) |
| `AUTOMOD_CROSSPOST_MIN_CHARS` | `12` | Messages shorter than this are ignored (greetings, reactions) |
| `AUTOMOD_CROSSPOST_SIMILARITY_PCT` | `80` | Token-overlap % at which two messages count as the same question |
| `AUTOMOD_CROSSPOST_AUTO_DELETE` | `false` | Set `true` to auto-delete duplicate copies (keeping the first); default alert-only |

### Helper-assist

| Variable | Default | Description |
|---|---|---|
| `HELP_CHANNEL_IDS` | *(disabled)* | Comma-separated forum or text channel IDs — enables solve button, auto-needinfo, stale sweep, and `/openposts` |
| `HELP_FORUM_CHANNEL_IDS` | *(none)* | Legacy alias for `HELP_CHANNEL_IDS`; still honoured and merged in |
| `TAG_SUGGEST_ENABLED` | `true` | Keyword → tag auto-suggestion |
| `CODE_FORMAT_SUGGEST_ENABLED` | `true` | Nudge for unformatted code pastes |
| `ASK_SUGGEST_ENABLED` | `false` | Nudge for "can I ask?" / "anyone here?" messages |
| `REQUEST_INFO_ROLE_IDS` | *(none)* | Comma-separated role IDs allowed to use the "Request more info" message command. Staff (Manage Messages) can always use it; unset means staff only. Usually the same helper/Trusted roles as below. |
| `SUGGEST_IMMUNE_ROLE_IDS` | *(none)* | Comma-separated role IDs whose holders never receive suggestions (Trusted, Knowledgeable, Helper, Moderator, etc.). Self-assignable notification roles should **not** be listed. |
| `SUGGEST_IGNORE_CHANNEL_IDS` | *(none)* | Comma-separated channel IDs where suggestions are suppressed entirely (e.g. staff channels). Listing a forum channel's ID silences all its threads. |
| `HELP_AUTO_NEEDINFO` | `false` | Set `true` to auto-post a concise checklist when a new help post is thin. Off by default — enable after observing the Mark Solved rollout. |
| `HELP_NEEDINFO_MIN_CHARS` | `120` | Combined character count (thread title + post body) below which a post counts as thin. Posts with a code block, inline code, image, or URL are never considered thin. |
| `HELP_STALE_SWEEP_ENABLED` | `true` | Nudge + auto-archive abandoned help posts |
| `HELP_STALE_NUDGE_HOURS` | `72` | Hours idle before a "still need help?" nudge (3 days) |
| `HELP_STALE_ARCHIVE_HOURS` | `168` | Hours after the nudge with no human reply before auto-archiving (7 days) |

Help assistants (settings only, no env var; change with `/settings` or `npm run settings`):

| Setting | Default | Description |
|---|---|---|
| `help.decoder.autoEnabled` | `true` | Explain a recognised error the asker posts in a help post, once per error type per post (at most two replies) |
| `help.decoder.contextMenuEnabled` | `true` | Allow the **Explain error** context menu |
| `help.similar.enabled` | `true` | List up to 3 similar solved posts in the first bot message of a new help post |
| `help.similar.lookbackDays` | `90` | How far back solved posts are indexed (max 365) |
| `help.similar.minScore` | `0.35` | Minimum TF-IDF cosine similarity (0.1-1). At least 2 shared uncommon keywords are always required |
| `help.imageTips.enabled` | `true` | Tips for tiny error screenshots and unreadable photos, once per post |
| `help.imageTips.blurThreshold` | `6` | Laplacian variance (measured at 512 px) below which a photo counts as blurry. Lower flags fewer; `0` turns the blur tip off |

The error-screenshot tip uses the automod OCR worker, so it is off when `automod.ocr.enabled` is off.
The similar-posts index needs `Read Message History` in the help channels (it lists archived threads).

### Server management

| Variable | Default | Description |
|---|---|---|
| `JOIN_LEAVE_LOG_CHANNEL_ID` | *(disabled)* | Member join/leave + invite-source logging |
| `CROSSPOST_CHANNEL_IDS` | *(disabled)* | Comma-separated announcement channels to auto-publish |
| `CROSSPOST_LOG_CHANNEL_ID` | *(disabled)* | Where auto-crosspost results are logged |
| `ROLE_SELECT_MESSAGE_ID` | *(disabled)* | Message whose buttons toggle opt-in roles |
| `EVENT_NOTIFS_ROLE_ID` | *(disabled)* | Role toggled by the "events" button |
| `SERVER_UPDATE_NOTIFS_ROLE_ID` | *(disabled)* | Role toggled by the "server_updates" button |

### Postgres (docker-compose only)

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_USER` | `arduino` | Database user |
| `POSTGRES_PASSWORD` | `arduino` | Database password — **change this** |
| `POSTGRES_DB` | `arduino` | Database name |
