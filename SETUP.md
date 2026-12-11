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
     - `Mention @everyone, @here and All Roles` (new automod alerts ping `@here` in the mod log; `logs.modAlertPing`)
   - Copy the generated URL, paste it in a browser, and invite the bot to your server.
   - Drag the bot's role **above** the member roles it must be able to time out, kick or ban, and above the opt-in roles it toggles.

   Instead of the URL generator you can fill in this template (Application ID is on the app's **General Information** page). `1460557573350` is exactly the permission list above:

   ```
   https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=1460557573350
   ```

   Re-inviting an already-present bot with this URL updates its managed role's permissions without kicking it.

---

## 2. Collect your Discord IDs

Enable Developer Mode: **User Settings → Advanced → Developer Mode**. You can then right-click any server, channel, role, or message to **Copy ID**.

You don't put these IDs in a file. After the bot is running (section 5), a
manager sets them in Discord with **`/settings menu`**: pick a section, pick a
setting, and choose the channel or role from a picker. The table says where
each one goes.

| What | Setting (section in `/settings menu`) |
|---|---|
| Server (guild) ID | `core.serverId` (CLI only, see 6b; defaults to the Arduino server) |
| Bot commands channel | `core.botCommandsChannelId` (Server and log channels) |
| Mod log channel (automod alerts) | `logs.modChannelId`. **Required for any automod**: without it, spam detection is off. New alerts ping `@here` (`logs.modAlertPing`): give the bot *Mention @everyone, @here and All Roles* there |
| Mod-action, message, member, join/leave logs | `logs.*` (Server and log channels) |
| Help channel(s) | `help.channelIds` (Help channels and suggestions) |
| Modmail channel and log | `modmail.channelId`, `modmail.logChannelId` (Modmail) |
| Trusted, Knowledgeable, Helper, Moderator, Manager roles | `roles.*` (Roles). Set these first, see 6b |
| Announcement channels to auto-publish | `crosspost.channelIds` (Server tools) |
| Role-select message and roles | `roleSelect.*` (Server tools) |

Every feature stays off until its channel is set.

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

To try everything in a throwaway server, invite a dev copy of the bot with **Administrator**, put its `BOT_TOKEN` and a `DATABASE_URL` in `.env`, run `npm run build`, and run:

```bash
node scripts/setup-test-server.mjs --server <test server id>
```

It creates a `bot-test` category with the log, modmail, bot-commands and help (forum) channels (staff ones hidden from `@everyone`) and stores their IDs as settings. It is safe to re-run (channels are reused by name) and refuses to run against the Arduino server.

> **Arduino deployment:** `core.serverId` defaults to the official Arduino
> server. If it doesn't match the server the bot is in, almost everything
> silently does nothing; the startup log says so (`Startup check:`).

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

`.env` holds secrets only. Everything else is a setting (section 6b).

```bash
cp .env.example .env
nano .env                    # or use your editor of choice
```

Fill in:

```dotenv
BOT_TOKEN=your_token_here
POSTGRES_PASSWORD=a-long-random-password   # URL-safe characters only
```

Leave `DATABASE_URL` unset with docker-compose (it is built from the
`POSTGRES_*` values).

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
- `Startup check: bot is not in core.serverId=...` (error) — wrong `core.serverId` (set it with the settings CLI); the log lists the guilds the bot *is* in. Nearly every feature is inert until fixed.
- `Startup check: <VAR> <id> not found in <guild>` — a configured channel ID is wrong or the bot can't see it.
- `Startup check: <VAR> #channel: missing ...` / `help channel #...: missing ...` — the bot lacks a channel permission there.
- `Startup check: automod guild permissions missing: ...` — Manage Messages / Moderate Members / Ban Members / Kick Members / Manage Server not granted.
- `Startup check: missing ViewAuditLog: ...` — the bot can't read the audit log, so bans, kicks and timeouts done with Discord's own tools are not recorded.
- `Startup check: bot's highest role (...) is at the bottom of the role list` — move the bot's role up so it can time out/kick/ban.
- `Automod: logs.modChannelId is not set — ALL spam detection is disabled` — set it in `/settings menu`.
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
Confirm `logs.modChannelId` is set in `/settings menu` (the bot logs a startup warning if it isn't). Post a test image in two different channels quickly — you should see an alert appear in the mod-log channel within seconds.

> ⚠️ Test with a **member account**: moderators and managers are exempt from all automod checks, and helpers from the text checks (their images are still checked).

While the blocklist corpus is still small, **learning mode** is active (see below): any image with at least one suspicion signal — scam keywords read from the image, a link, a burst, a new account — is posted to the mod log so moderators can train the filter with the Confirm/Not-spam buttons.

Run `/automod guide` once: it posts and pins a short guide to the alert buttons in the mod-log channel (alerts themselves only carry short button labels). Run it again after an update to refresh the pinned copy.

How image alerts behave:
- Each alert shows who posted (with account age and join date), the image, the channels with jump links, what the bot already did, and the confidence in plain words.
- When several accounts post the same image, they share **one alert** that keeps updating (for 10 minutes after it is posted, at most one edit every 3 seconds) until a moderator clicks a button. The account buttons on it act on every raid account, up to 25; accounts that posted the image with a real message are listed but not acted on.
- **Scam** and **Ban** ask for a second click before acting. Message-flooding and cross-posting alerts only have Time out, Delete messages, Ban and Not spam (dismiss).
- **Not spam** on an image that was confirmed as a scam also takes back the scam words that confirmation taught. Review learned words with `/automod keywords list`.

**Help-channel features active?**
Open a new thread in a configured help channel. You should see a "Mark Solved" button appear. If you turned on `help.autoNeedinfo` (off by default), a short post with no code/image also gets the needinfo checklist automatically.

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
3. **Invite** the new bot with the permissions URL from section 1 (`permissions=1460557573350`, `client_id` = the new Application ID).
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

## Legacy environment variables

Older releases read settings from `.env`. This release only reads `BOT_TOKEN`,
`DATABASE_URL`, the `POSTGRES_*` values and the build stamps (`GIT_SHA`,
`BUILD_DATE`). The old names (`SERVER_ID`, `MOD_LOG_CHANNEL_ID`,
`HELP_CHANNEL_IDS`, `AUTOMOD_*`, ...) are only understood by
`npm run settings -- import-env`, which copies them into the settings once.
The bot warns at startup if any are still set. To see every setting, its
default and description: `/settings view` or `npm run settings -- list`.

The old helper/Trusted role lists (`SUGGEST_IMMUNE_ROLE_IDS`,
`REQUEST_INFO_ROLE_IDS`, `AUTOMOD_IMMUNE_ROLE_IDS`) import as
`roles.trustedRoleIds`; move helper roles to `roles.helperRoleIds` afterwards.
