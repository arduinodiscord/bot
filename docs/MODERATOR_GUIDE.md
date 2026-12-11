# Moderator and helper quick start

This bot replaces YAGPDB's moderation and automod and the old Modmail bot on the Arduino Discord. This page covers what you need on day one. Defaults are listed; managers can change most of them with `/settings`.

## Channels you will see

| Channel | What goes there |
| --- | --- |
| **Mod log** | Automod and join-raid alerts, with buttons. The button guide is pinned there (`/automod guide` reposts it). |
| **Action log** | One entry per moderation action: warnings, timeouts, kicks, bans, purges, settings changes. Each has a case ID in the footer. |
| **Message, member and join/leave logs** | Edited and deleted messages, nickname/role/timeout changes, joins with the invite used. |
| **Modmail channel** | One thread per modmail ticket. Closed tickets go to the modmail log with a transcript. |

## What the bot does on its own

**Spam images** (the crypto and fake-giveaway raids):

- **Exact copy of an image a moderator confirmed as a scam:** the poster is banned and their messages are deleted. This is the only automatic ban.
- **High confidence:** the poster is timed out (1 hour) and the messages are deleted.
- **Medium or low confidence:** alert only. Nothing happens until someone clicks a button.
- Several accounts posting the same image share one alert that keeps updating.
- Images are checked wherever they come from: uploads, image links, forwards, and images **added later by editing** a message.
- Every new alert pings `@here` in the mod log. Updates to an open raid alert don't ping again.

**Learning mode.** The bot starts out knowing no scam images, so for the first weeks it posts alerts for anything slightly suspicious, many of them harmless. Expect noise. Every Scam, Spam or Not spam click teaches it, and it goes quiet once enough scam images are confirmed.

**Text rules** (replacing YAGPDB automod). Moderators are exempt. Helpers are exempt too, except for phishing links and sites on the denylist.

| Rule | What it catches | What the bot does |
| --- | --- | --- |
| Spam | Phishing or lookalike links, invites to other servers, an invite in a member's name, the same message 4 times in 30 seconds, disguised links, sites on the denylist | Deletes, DMs the member, times them out for 3 hours, adds a spam violation, alerts. **3 violations in 48 hours: kick.** |
| Banned words | The banned-word list | Deletes, posts a short notice in the channel, alerts |
| Mass mentions | 5 or more people or roles in one message, or @everyone/@here with a link from someone who can't ping | Deletes, posts a notice |
| Zalgo text | Stacked combining characters | Deletes, posts a notice |

Caps and emoji rules exist but are off. When the bot isn't sure (an invite it couldn't check, a disguised link to a site that isn't a known scam), it only alerts.

**Flooding and cross-posting.** Many short messages in a row, or the same question in several channels, post an alert. Nothing is deleted or timed out by default. Helpers are exempt.

**Join raids.** A burst of joins (10 in a minute, or 5 accounts younger than 7 days) posts one alert listing the accounts. It keeps updating while the raid lasts.

## Alert buttons

**Delete messages only** needs a helper; every other button needs a moderator. You also can't act on anyone whose highest role is at or above yours. Buttons stop working after 24 hours or a bot restart; act by hand then.

**Image alerts.** With several accounts, the labels say how many (up to 25).

| Button | Use it when | What it does |
| --- | --- | --- |
| **Scam: ban, blocklist image** | Only for real scam graphics (crypto, fake giveaways). | Bans, deletes, blocklists the image. Later posts of it are banned automatically. Asks you to confirm. |
| **Spam: time out, blocklist image** | Unwanted but not a scam (ads, junk). | Times out, deletes, blocklists the image as spam. |
| **Ban user only** | The scammer attached an innocent image (a meme, a board photo). | Bans without blocklisting, so the innocent image never triggers auto-bans. Asks you to confirm. |
| **Time out user only** / **Delete messages only** | You want just that. | Nothing is blocklisted. |
| **Not spam (undo)** | The bot got it wrong. | Takes the image off the blocklist, stops flagging it, lifts timeouts the bot gave and forgets scam words it learned from it. **It can't unban anyone or bring back deleted messages.** Use `/unban` if needed. |

**Flooding and cross-posting alerts:** Time out, Delete messages, Ban (asks to confirm), Not spam (dismiss).

**Text-rule alerts:** Time out, Ban (asks to confirm), **Not a violation** (removes the spam violation and lifts the bot's timeout; deleted messages stay deleted).

**Join-raid alerts:** Raise verification level (and Restore verification level afterwards), Kick listed accounts (skips staff and anyone at or above your role), Dismiss.

## Moderation commands

All replies are visible only to you. Every action is posted to the action log and saved to the member's history.

| Command | Example |
| --- | --- |
| `/warn` | `/warn user:@name reason:Spamming invites` (they get a DM) |
| `/warnings` | `/warnings user:@name` shows warnings and every other case, newest first |
| `/delwarn` | `/delwarn id:1a2b3c4d reason:Issued by mistake` (ID from `/warnings`) |
| `/clearwarnings` | `/clearwarnings user:@name reason:Clean slate` |
| `/modnote` | `/modnote add user:@name note:Explained the cross-posting rule, took it well`. A quiet note for other moderators, not a warning: the member isn't told and it doesn't count toward timeouts. `/modnote list`, `/modnote remove id:...`. Notes also show in `/warnings`. |
| `/reason` | `/reason case:1a2b3c4d reason:Better reason` (also updates the action log entry) |
| `/timeout` or `/mute` | `/timeout user:@name duration:30` (a bare number is minutes; `2h`, `1d`, up to 28 days) |
| `/untimeout` or `/unmute` | `/untimeout user:@name` |
| `/kick` | `/kick user:@name reason:Ignoring warnings` |
| `/ban` | `/ban user:@name reason:Scam links` (permanent). Add `duration:7d` for a temporary ban, `delete_messages:` to clear their recent messages. Paste an ID to ban someone who isn't in the server. |
| `/unban` | `/unban user_id:123456789012345678` |
| `/purge` | `/purge count:20`, or `/purge count:50 user:@name` (searches the last 100 messages; Discord can't bulk-delete messages over 14 days old) |

- Bans, kicks and timeouts done with Discord's own tools (right-click > Ban, etc.) are recorded in the history and action log too.
- **No YAGPDB history was imported.** Everyone starts with a clean record. Check YAGPDB's logs for anything older.
- Cases are kept for 1 year.

## Modmail

Members DM the bot and confirm with **Send to staff**. Each ticket is a thread in the modmail channel, starting with a card about the member (account age, roles, past tickets, cases).

- **Anything you type in the thread stays internal.** The member never sees it.
- Answer with the buttons on the card or with commands:
  - `/reply message:...` sends under your name. `/areply` sends as "Arduino Staff Team".
  - `/note text:...` adds a note to the transcript only.
  - `/snippet send name:...` sends a saved reply or any tag. `/snippet list` shows them. 
  - `/close` closes now. `/close delay:2h` closes later unless the member replies. `/close delay:cancel` stops it. `silent:true` skips the DM.
- `/contact user:@name message:...` opens a ticket with a member yourself.
- `/block user:@name duration:7d` stops someone from opening tickets (leave out `duration` for permanent). `/unblock` lifts it.

## Helper tools

- `/tag name:needinfo user:@name` posts a help tag. Most tags go to the bot-commands channel and point the member there.
- **Request more info:** right-click a message > Apps > Request more info. Posts the needinfo checklist as a reply. Trusted members and up.
- **Explain error:** right-click a message > Apps > Explain error. Explains a recognised Arduino or ESP error (avrdude, Guru Meditation, missing library, ...). Helpers and up post it as a reply; everyone else sees it privately. In help posts the bot also explains the asker's errors on its own, once per error, and can be switched off with `/settings` (`help.decoder.autoEnabled`).
- `/solved` (optionally `helper:@name` to thank them) marks a help post solved and closes it. The post's author can also click **Mark solved**.
- `/openposts` lists open help posts, longest-waiting first.
- Help posts with no activity for 3 days get a nudge, and are closed a week later if nobody replies.

## Roles and settings

Access follows the server's roles. Each level can do everything the levels above it in this table can.

| Level | Can |
| --- | --- |
| Trusted, Knowledgeable | No tag suggestions. Request more info. |
| Helper | `/purge`, the **Delete messages** alert button, `/solved` on any post, no cooldowns. Exempt from the text checks except phishing and denylisted links; images are still checked. |
| Moderator | Warn, time out, kick, ban, unban, `/reason`, the other alert buttons, join-raid buttons, modmail. Fully exempt from automod. |
| Manager | `/settings`, `/automod` (lists, keywords, guide), `/say` |

The server owner and Administrator always count as managers. The roles for each level are set in `/settings` (`roles.*`). Until a level has roles set, the matching Discord permission stands in: Manage Messages for helper, Ban Members for moderator, Manage Server for manager.

`/settings menu` is the easy way in: pick a section, pick a setting, and change it with a role or channel picker, on/off buttons, a dropdown or a short form. No setting names to remember. `/settings view`, `get`, `set`, `reset` and `history` do the same by name. Every change is posted to the action log. Changing the `roles.*` settings needs Manage Server. `/automod status` shows which text rules are on; `/automod filter` edits the banned-word list, website denylist and allowed invites.

## Getting help

Something looks wrong, or the bot did something it shouldn't? Ask in the staff channel and include a link to the alert or message. Bugs and feature requests: [github.com/arduinodiscord/bot](https://github.com/arduinodiscord/bot).
