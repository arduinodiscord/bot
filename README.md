<div align="center">

# 🤖 Arduino Discord Bot

### The community bot powering the official **[Arduino Discord](https://arduino.cc/discord)**

Helpful tags, moderation, automod, logs, modmail and server automation — built for the people who keep the server running.

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![discord.js](https://img.shields.io/badge/discord.js-14-5865F2?logo=discord&logoColor=white)](https://discord.js.org)
[![Sapphire](https://img.shields.io/badge/framework-Sapphire-1e88e5)](https://www.sapphirejs.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Node](https://img.shields.io/badge/Node-LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org)

</div>

---

## ✨ Highlights

| | |
|---|---|
| 🏷️ **Slash-command tags** | Curated troubleshooting guides (`/tag`) — AVRDUDE errors, level shifters, powering boards, and more |
| 🛡️ **Image-spam automod** | Catches the image-cluster spam wave with burst + cross-channel fan-out + perceptual-hash detection, and a one-click moderator console |
| 🚫 **Automod text rules** | The server's old YAGPDB rules: phishing/lookalike links, foreign invites, masked links, duplicates and a website denylist → delete + 3h timeout, kick on repeat; plus banned words, mass mentions and Zalgo |
| 🔨 **Moderation commands** | `/warn` (with optional auto-timeout escalation), `/warnings`, `/timeout`, `/kick`, `/ban`, `/purge`… every action logged to a mod-action channel |
| 📜 **Logs** | Message edits/deletes/bulk deletes, member nickname/role/name/timeout changes, join/leave with invite source |
| 🚨 **Join-raid detection** | Alerts on a wave of joins (or of young accounts), with buttons to raise verification or kick the wave; optional minimum account age |
| 📬 **Modmail** | Members DM the bot; each conversation becomes a staff ticket thread with replies, notes, snippets, scheduled close and transcripts |
| 🧰 **Server automation** | Auto-crosspost, join/leave + invite-source logging, role-select buttons, message-link quoting |
| 🗣️ **Staff tooling** | `/say` to broadcast rich embeds as the bot |
| 🐳 **One-command deploy** | `docker compose up` — bot + Postgres, migrations applied automatically |

---

## 🚀 Quick start

### With Docker (recommended)

```bash
git clone https://github.com/arduinodiscord/bot.git
cd bot
cp .env.example .env          # add your BOT_TOKEN (+ any feature channel IDs)
docker compose up -d --build  # builds the bot, starts Postgres, applies migrations
```

That's it — the bot connects, registers its slash commands, and is ready.

### Local development

```bash
npm install
cp .env.example .env          # set BOT_TOKEN
npm run dev                   # rebuilds on change (tsc -w) and restarts the bot (node --watch)
```

> **Privileged intents:** enable **Message Content** and **Server Members** for
> your application in the [Discord Developer Portal](https://discord.com/developers/applications).
> Invite it with the permission set in [SETUP.md](SETUP.md) (section 1), which includes a ready-made invite URL.

---

## ⚙️ Configuration

Only `BOT_TOKEN` is required (plus `DATABASE_URL`, which Docker wires up, for
anything that stores data); every other feature self-disables until it is
configured.

Everything else is a **setting** stored in the database and changed while the
bot runs, no restart needed:

- **In Discord:** community managers use `/settings menu` to browse sections
  and change settings with pickers, buttons and forms (no setting names
  needed), or `/settings view|get|set|reset|history` by name. Every change is
  logged to the action log.
- **On the server:** `docker compose exec bot npm run settings -- list` (also
  `get`, `set`, `unset`, `history`, `import-env`). A few settings can only be
  changed here.

See [SETUP.md, section 6b](SETUP.md#6b-settings) for who can use `/settings`,
the role settings, and the CLI-only settings.

---

## 💬 Commands

All commands are Discord **slash commands** — type `/` in the server.

| Command | Description |
|---|---|
| `/tag name:<tag> [user:@user]` | Post a curated troubleshooting guide, optionally pinging someone |
| `/solved [helper:@user]` | Mark the current help post solved (and thank a helper); closes the thread |
| `/openposts` | List open help posts waiting for an answer, oldest first (ephemeral) |
| `/calc <calculator>` | Electronics and Arduino calculators: `expression`, `ohm`, `resistor decode\|encode`, `led`, `divider`, `rc`, `capcode`, `battery`, `arduino adc\|timer\|baud\|rollover`, `convert`, `awg`, `transistor`, `regulator`. Numbers take SI suffixes (`4.7k`, `100n`, `4k7`). Public by default (`private:true` for only you; 5s cooldown on public replies, helpers exempt) |
| `/about` | Bot, Node, and version info |
| `/ping` | Latency & uptime |
| `/say channel:<#ch> title:… description:…` | **Manager** — send a custom embed (optional `fields` as `Name::Value \| Name::Value`, and `thumbnail`) |
| `/settings view\|get\|set\|reset\|history` | **Manage Server or a manager role** — view and change bot settings live (ephemeral) |

Plus two right-click (message context-menu, **Apps**) actions: **"Request more
info"** posts the `needinfo` checklist to an asker in one click, and **"Explain
error"** explains a recognised Arduino/ESP error in a message (privately for
members; helpers post it as a reply).

<details>
<summary><strong>🔨 Moderation commands</strong> (staff; default permission shown, adjustable in Server Settings → Integrations)</summary>

| Command | Default permission | Description |
|---|---|---|
| `/warn user reason` | Moderator | Warn a member: records it, DMs them and logs it (auto-timeout at `moderation.warnTimeoutThreshold`) |
| `/warnings user` | Moderator | Show a user's warnings and moderation history (needs the database) |
| `/delwarn id [reason]` | Moderator | Revoke a warning by its ID (shown in `/warnings`) |
| `/modnote add/list/remove` | Moderator | Quiet notes about a member for other moderators; not a warning, the member isn't told. Shown in `/warnings` |
| `/clearwarnings user [reason]` | Moderator | Revoke all of a user's active warnings (skips ones issued by a higher rank) |
| `/reason case reason` | Moderator | Change the reason of a logged case (original moderator, a higher rank, or a manager) |
| `/timeout user duration [reason]` (alias `/mute`) | Moderator | Time out a member (e.g. `10m`, `1h30m`, or a plain number of minutes; max 28 days) |
| `/untimeout user [reason]` (alias `/unmute`) | Moderator | Remove a member's timeout |
| `/kick user reason` | Moderator | Kick a member from the server |
| `/ban user reason [duration] [delete_messages]` | Moderator | Ban a user (works by ID for users not in the server); with `duration` (e.g. `7d`, max 365d, needs the database) the ban is lifted automatically |
| `/unban user_id [reason]` | Moderator | Unban a user by their ID (cancels a scheduled temporary-ban unban) |
| `/purge count [user] [reason]` | Helper | Bulk-delete up to 100 recent messages in this channel, optionally from one user |
| `/automod filter add\|remove\|list` · `/automod status` | Manage Server | Edit the banned-word list, website denylist and invite allowlist; show which rules are on and their thresholds |

</details>

<details>
<summary><strong>📬 Modmail commands</strong> (moderators; used inside a ticket thread)</summary>

| Command | Description |
|---|---|
| `/reply message [attachment]` | Reply to the ticket's user (shows your name) |
| `/areply message [attachment]` | Reply anonymously, as "Arduino Staff Team" |
| `/note text` | Add an internal note (not sent to the user) |
| `/snippet send\|add\|remove\|list` | Send or manage saved replies (tags can be sent too; add/remove need Manage Messages) |
| `/close [delay] [reason] [silent]` | Close now or after a delay (`2h`, `1d`; `cancel` stops a scheduled close) |
| `/block user [reason] [duration]` · `/unblock user` | Stop (or allow again) a user opening tickets |
| `/contact user [message] [anonymous]` | Open a ticket with a user from the staff side |

</details>

<details>
<summary><strong>📚 Available <code>/tag</code> topics</strong></summary>

`ai` · `ask` · `avrdude` · `codeblock` · `debounce` · `espcomm` · `help` ·
`hid` · `lab` · `language` · `levelShifter` · `libmissing` · `needinfo` ·
`ninevolt` · `power` · `pullup` · `reinstall` · `wiki`

</details>

---

## 🛡️ Image-spam automod

A wave of spam — both freshly-joined accounts and **compromised long-time
members** — posts *clusters of images* to advertise. This bot targets exactly
that pattern without ever disabling image sharing server-wide.

**Detection**
- **Burst** — several image messages from one user in a short window (stricter for new members) → *alerts mods*.
- **Cross-channel fan-out** — the same image across multiple channels → *high confidence* (this is what catches compromised veterans, where account age tells you nothing).
- **Known-spam blocklist** — once a mod confirms an alert, that image is fingerprinted and future copies are caught instantly.

Uploaded images, image links Discord shows as images, and forwarded images
are all checked, and so are images **added later by editing a message** (a
text post in several channels that gets images edited in is caught like the
same images posted directly; adding them by an edit counts as a warning sign).

Each image gets a cheap **metadata signature** (catches identical re-uploads)
*and* a **perceptual hash** (dHash from a tiny thumbnail — catches re-encoded /
resized copies via Hamming distance).

**Response (tiered):** high-confidence hits auto-delete + timeout and then
alert; bursts only alert. Every alert lands in the mod-log channel with
**Confirm / Timeout / Ban / Delete / Not spam** buttons — a human stays in the
loop, and each new alert pings `@here` (`logs.modAlertPing`, on by default;
the bot needs *Mention @everyone, @here and All Roles* in that channel). Members with *Manage Messages* (or a configured immune role) are never
inspected.

> Together with the [text rules](#-automod-text-rules) below, this replaces YAGPDB's AutoMod.

---

## 🌊 Text-flooding automod

Some users fragment a single thought across a stream of one-word messages
instead of sending it as one message — which buries ongoing conversation and
leaves no room to reply. The bot flags this pattern: **N short messages from
one user inside a short window** (`AUTOMOD_FLOOD_*`, defaults: 5 messages ≤ 25
chars in 15 s) lands a **Message flooding** alert in the same mod-log console as
the image automod, with the same Confirm / Timeout / Ban / Delete / Not-spam
buttons. By default it only alerts (flooding is usually a habit, not an attack);
set `automod.flood.autoTimeout` (on) to also time the user out automatically.
Members with *Manage Messages* (or a configured immune role) are never flagged.

---

## 📡 Cross-channel question-spam automod

New members often fire the *same* question into every channel at once instead
of the one that fits. Two tenure-aware signals catch this (`AUTOMOD_CROSSPOST_*`):

- **Near-identical fan-out** (any tenure) — the same question (token-overlap ≥
  `SIMILARITY_PCT`, default 80%) across `CHANNELS`+ channels (default 2) inside
  the window. High confidence, so the bot **auto-deletes the duplicate copies,
  keeping the first**, then alerts.
- **New-member spread** (recent joiners only) — posting substantive messages in
  `SPREAD_CHANNELS`+ channels (default 3) at once, even when reworded enough to
  dodge the similarity check. Alerts only — these aren't strict duplicates.

Both surface in the same mod-log console with the usual action buttons, reuse
the existing new-member window, and respect the immune-role/permission checks.
Short greetings and reactions (below `MIN_CHARS`) are ignored.

---

## 🚫 Automod text rules

A port of the server's YAGPDB AutoMod setup (`src/utils/automod/rules/`). Needs
`logs.modChannelId`. Moderators are exempt; helpers are exempt except for
dangerous links. Edited and forwarded
messages are checked too.

- **Spam** (one composite rule): phishing and Discord/Steam lookalike links
  (plus an optional downloaded phishing list), invites to other servers, masked
  links that open a different site than they show, the same message repeated
  in one channel, a staff-managed website denylist, and an invite in a
  member's name. A hit **deletes, DMs, times out for 3 hours, records a
  violation and alerts mods**; **3 violations in 48 hours kick**. A burst
  counts as one violation. A masked link between two ordinary sites, or an
  invite Discord can't look up right now, only alerts. Discord's own AutoMod
  hits can be added as a trigger (off by default).
- **Banned words** (empty by default; code is ignored), **mass mentions** and
  **Zalgo text**: delete with a short self-deleting notice. An
  `@everyone`/`@here` from someone who can't ping only counts with a link.
- **Caps** and **emoji**: available, off by default.

Only Spam records violations. Official sites (arduino.cc, github.com,
discord.com, youtube.com and others) can't be denylisted.

Each rule's actions and thresholds are tunable, and staff edit the
banned-word list, website denylist and invite allowlist live with
`/automod filter` (saved to Postgres when connected, in memory otherwise).
Alerts carry **Time out / Ban / Not a violation** buttons (Ban asks to confirm).

---

## 🔨 Moderation & logs

- **Moderation commands** (see [Commands](#-commands)) respect role hierarchy,
  DM the target where relevant, and post every action to the mod-action log
  channel (falls back to the automod mod-log). With a database, warnings and
  actions are kept as moderation history; reaching a configurable number of
  active warnings can time the member out automatically.
- **Message log** — edits, deletes and bulk deletes (as a `.txt` transcript).
  Old text comes only from the in-memory message cache, which is capped at 24
  hours; it is never written to disk.
- **Member log** — nickname, role, username/display-name and timeout changes.
- **Join-raid detection** — a burst of joins, or of young accounts, posts one
  alert per wave to the mod-log with **Raise verification level / Restore /
  Kick listed accounts / Dismiss** buttons. A wave ends when joins slow down,
  after 15 minutes, or when dismissed; the kick only covers accounts that
  joined during the wave. An optional minimum account age
  flags (or kicks) brand-new accounts as they join.

---

## 📬 Modmail

Members DM the bot to reach staff. After a "Send this to the staff?"
confirmation, each conversation becomes a private thread (or forum post) in a
staff channel; staff answer with `/reply` / `/areply` or the thread buttons,
keep internal `/note`s, and `/close` (optionally on a delay). Closed tickets are
logged with a `.txt` transcript. Includes blocks, saved snippets, a per-user
ticket limit, relayed edits, and retention-based cleanup. **Needs Postgres.**
While modmail is on, the bot's status reads "📬 DM me to message the mods".

---

## 🧰 Server management

Ambient helpers, each self-disabling until configured:

- **Auto-crosspost** announcement channels, with logging.
- **Join/leave logging** with invite-source attribution (+ optional analytics when a DB is present).
- **Role-select buttons** to toggle event / server-update opt-in roles.
- **Message-link flattening** — quote a linked message inline for context.
- **Sticky command guide** in the bot-commands channel: a short list of the common commands, moved back to the bottom after `sticky.minMessages` messages (default 10), at most every `sticky.minIntervalSeconds` (default 5 minutes). Turn off with `sticky.enabled`.

---

## 🙌 Helper assist

Features aimed at taking repetitive load off the community members who answer
the most questions:

- **Keyword → tag suggestions** — when a message matches a known signature
  (AVRDUDE, missing-library, ESP upload, level shifters, power, pull-ups, 9V,
  HID, debounce…), the bot offers the matching tag via a single button, so
  askers self-serve before a helper repeats a canned answer. Each trigger lives
  next to its tag in `tags.ts`. Per-user cooldown; toggle with `suggest.tagEnabled`.
  **Trusted members and up** (Trusted, Knowledgeable, helpers, moderators,
  managers; see the `roles.*` settings) are never shown suggestions.
- **Unformatted-code nudge** — detects code pasted as plain text and offers the
  `codeblock` tag, the single most-repeated ask. Toggle `suggest.codeFormatEnabled`.
  Subject to the same role exemption as keyword suggestions.
- **"Just ask" nudge** — replies to low-effort pings ("can I ask?", "anyone
  here?") with the `ask` tag. Conservative patterns; off by default, turn on `suggest.askEnabled`.
  Subject to the same role exemption as keyword suggestions.
- **Suggestion ignore list** — set `suggest.ignoreChannelIds` to suppress all
  three suggestions in specific channels (e.g. staff channels). Listing a forum
  channel's ID silences all its threads.
- **"Request more info" context-menu** — right-click any message → *Request more
  info* to post the `needinfo` checklist to the asker in one click. Trusted
  members and up.
- **Auto-needinfo on thin posts** — when a new help thread lacks substance (no
  code, image, URL, or inline code, and the post title + body together are under
  `help.needinfoMinChars` characters), the bot sends a concise checklist and the
  Mark Solved button in a single message. **Off by default** (turn on `help.autoNeedinfo`). The full `/tag needinfo` checklist used by helpers is unaffected.
- **Solve workflow** — a **Mark Solved** button on new help threads (set
  `help.channelIds`) plus `/solved [helper:@user]`, which closes the post and
  credits whoever helped.
- **Stale-post nudge & auto-archive** — abandoned help posts get a "still need
  help?" nudge after a few days, then auto-archive only if no one replies for a
  while longer (defaults 3 then 7 days — helpers often take a while; tune with
  `help.staleNudgeHours` / `help.staleArchiveHours`).
- **`/openposts`** — an ephemeral digest of open help posts, oldest-waiting
  first, so helpers can pick up whatever's been waiting longest.
- **Error decoder** — a curated table of common errors (avrdude sync, sketch too
  big, undeclared names, missing headers, ESP upload failures, Guru Meditation
  crashes incl. null pointers, ESP reset reasons and exceptions, watchdogs,
  brownout, busy or forbidden serial ports, …) with a plain explanation and the
  likely fixes. In help posts, an error the asker posts is explained once per
  error type (at most two replies per post), with a button for the matching tag;
  the tag suggester stays quiet on that message. Anywhere, right-click →
  *Explain error*. Settings `help.decoder.autoEnabled` / `contextMenuEnabled`.
- **Similar solved posts** — a new help post's first bot message lists up to 3
  recently solved posts (✅ title, last `help.similar.lookbackDays` days) whose
  title and opening message share uncommon keywords with it. Nothing is shown
  for weak matches (`help.similar.minScore`). The index is built in memory from
  archived threads and refreshed at most every 30 minutes.
- **Image tips** — once per help post, for images in the asker's first few
  messages: a tiny or one-line-cropped screenshot whose OCR reads like an IDE
  error gets "copy the error text instead" (and the error is decoded), and a
  photo too blurry to read gets a tip plus a pointer to a wiring diagram.
  Settings `help.imageTips.enabled` / `blurThreshold`.

> The help assistants (decoder, similar posts, image tips) only act in help
> posts, only for the asker, never for Trusted members and up, and fold into
> the bot's Mark Solved message where they can.

> **Help channels can be forum *or* text channels.** List both kinds in
> `help.channelIds` — forum posts and threads opened inside text help channels
> get the same Mark-Solved / needinfo / stale-sweep / `/openposts` treatment.
> The keyword/code/ask suggestions and *Request more info* work server-wide
> regardless of channel type (subject to role exemptions and ignore lists).
> Plain, thread-less messages in a text channel can't be archived, so the thread
> lifecycle simply doesn't apply to them.

## 🏗️ Project structure

```
src/
├── index.ts                 # client bootstrap (intents, presence, login)
├── commands/                # slash commands (tags, help posts, moderation, /automod, modmail)
├── listeners/               # gateway events (messages, members, invites, logs, automod, modmail DMs…)
├── interaction-handlers/    # buttons & modals (spam/rule consoles, join raid, modmail, role-select, tags)
└── utils/
    ├── automod/             # spam detection (image, flood, crosspost, join raid) + rules/ (text rules)
    ├── moderation/          # moderation commands: actions, escalation, hierarchy, purge, records
    ├── modlog/              # message and member logs
    ├── calc/                # /calc math: safe expression parser, circuits, color codes, AVR timers (pure, unit-tested)
    ├── modmail/             # modmail service, DM flow, transcripts, snippets, blocks, hooks
    ├── config.ts            # env-driven configuration
    ├── db.ts                # optional Prisma (pg driver adapter) with in-memory fallback
    ├── tags.ts              # tag content + schema
    └── embed.ts             # shared base embed
prisma/                      # schema + migrations
```

**Stack:** [discord.js v14](https://discord.js.org) · [Sapphire framework](https://www.sapphirejs.dev) · TypeScript 6 · Prisma 7 (+ Postgres, optional).

---

## 🤝 Contributing

Want to add a tag or a feature? PRs welcome!

1. Fork & branch.
2. **Add a tag:** edit [`src/utils/tags.ts`](src/utils/tags.ts) and add it to the `.addChoices()` list in [`src/commands/tag.ts`](src/commands/tag.ts).
3. `npm run build` to type-check.
4. Open a PR against `staging` with a clear description.

Found a bug or have an idea? [Open an issue](https://github.com/arduinodiscord/bot/issues).

---

<div align="center">

**License:** [GPL-3.0-or-later](LICENSE) · Made with ❤️ by the Arduino Discord community

</div>
