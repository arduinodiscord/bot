# Privacy Policy

**Effective:** 25 November 2026

This policy explains what data the Arduino Discord bot (the "bot") processes and why. The bot is the custom, open-source bot for the Arduino community Discord server ([arduino.cc/discord](https://arduino.cc/discord)). It is run by that server's volunteer staff team (the "staff", "we"). It operates only in that server.

The bot's source code is public at [github.com/arduinodiscord/bot](https://github.com/arduinodiscord/bot), so anything described here can be checked against the code.

## Summary

- The bot reads messages posted in the server in order to **stop scams and spam** and to **help people get answers**.
- **We never store the text or images of the messages you post in the server.** They are checked in memory and then discarded. The only exception is a short-lived in-memory copy used to log edited and deleted messages to a private staff channel, described below.
- **Modmail is different:** if you message the bot directly to contact the staff, that conversation is saved so the staff can follow it up. It is deleted a year after the ticket closes.
- We store a small amount of data: fingerprints of images that moderators confirmed as scams, words taken from those scam images, a record of moderation actions, and the times members joined and left. It is kept only as long as described below.
- We do **not** sell, share, or rent data. We do **not** use it for advertising. We do **not** use it to train AI or machine-learning models.

## What the bot processes, and why

### Messages and attachments (Message Content)

When you post in the server, the bot reads the message text and any image attachments. It uses them to:

- **Detect scams and spam.** The bot fingerprints images and compares them with images posted by other accounts and in other channels. It reads text inside images using optical character recognition (OCR), which runs locally on our server, and looks for known scam words and links. It also detects the same message being pasted across many channels and rapid message flooding, and filters banned words, phishing links and unapproved server invites.
- **Offer help.** It notices unformatted code or common help topics and offers a button that shows the relevant help article. It also checks whether a new help post includes enough detail, explains common error messages, and checks whether images in a help post are readable (a cropped error screenshot is read with OCR; photos are measured for blur).
- **Suggest similar solved posts.** It reads the titles and opening messages of public help posts that were marked solved in the last few months, to point new help posts to similar ones. This index is kept only in memory, rebuilt from Discord, and never saved.
- **Preview linked messages** from the same server.

This processing happens **in memory**. For cross-channel and cross-account comparison, recent message fingerprints and text are held in memory for a few minutes, and are then discarded. Message text and images are never written to a database or to disk.

### Edit and delete logs

So that moderators can review content that was changed or removed (for example a scam link edited in after posting, or a message deleted to hide abuse), the bot holds recent messages **in memory** for up to 24 hours. When a message is edited or deleted, the bot posts the earlier text, and the new text for an edit, to a private moderator channel **inside Discord**. The in-memory copy is then discarded. It is never written to a database or to disk, and it is lost whenever the bot restarts.

When the bot flags something, it posts an alert to a private moderator channel **inside Discord**. The alert can include a preview of the flagged image, any text detected in it, and an excerpt of the flagged message, so moderators can review it. Depending on the rule, the bot may delete the message, time you out, or show a short notice in the channel. When Discord's own AutoMod blocks one of your messages, the bot treats that as a spam hit too.

To recognise phishing links, the bot can download a public list of known phishing domains. Nothing about your messages is sent to get it.

### Members (Server Members)

The bot receives join, leave and member-update events so moderators can see new and departing members in a private staff log. Join events are also used to spot raid waves, where many new or very young accounts join in a short window, and to alert moderators. The log can include the account's creation date and which invite was used to join. Changes to nicknames, roles, usernames and display names, and timeouts being applied or lifted, are logged to private staff channels for moderation accountability. If the staff enable a minimum account age, accounts younger than that are flagged in the join log, and can be removed from the server automatically.

The bot may also use your account age and the date you joined the server when judging whether a post looks like spam. Brand-new accounts are a common source of scam posts.

### Moderation

Moderators can warn, time out, kick, ban (permanently or for a set time), and unban members, and bulk-delete messages, through the bot's commands. When you are warned, timed out, kicked, or banned, the bot tries to send you a direct message saying so, with the reason (and, for a temporary ban, when it ends). Each action is recorded (see below) and posted to a private moderator channel inside Discord. Bans, kicks, and timeouts that moderators apply with Discord's own tools instead of the bot are read from the server's audit log and recorded the same way.

### Modmail (direct messages to the bot)

You can contact the server staff privately by sending the bot a direct message. The bot asks you to confirm first, then opens a ticket: a private thread that only staff can see. Your messages are relayed into it, and staff replies are sent back to you by the bot. Staff can reply under their own name or anonymously as "Arduino Staff Team". They can also write internal notes on a ticket, which you do not see.

Because a ticket can be about a report, an appeal, or a problem that takes days to resolve, **the conversation is saved**: your messages, staff replies, internal notes, and the names and links of any attachments (the files themselves are re-posted in the staff thread, not saved by the bot). If you edit a message, the original text and each edit are saved. When the ticket closes, a transcript is also posted to a private staff channel inside Discord. A year after the ticket closes, the bot deletes the saved conversation, the staff thread (with the re-posted files), and that transcript.

Staff can block a user from opening tickets, for example after abusive messages.

## What we store

We run the database ourselves. It is not shared with any third party. The database is encrypted at rest, and so are its backups.

| Data | Why | How long |
|---|---|---|
| Fingerprints of images a moderator **confirmed as scam or spam**, or marked as safe. A fingerprint is file size, image dimensions, and a 64-bit perceptual hash, with the moderator's ID. It is not the image, and the image cannot be rebuilt from it. | Recognise the same scam image when it is posted again. | Until a moderator removes it. |
| Individual words read from images a moderator confirmed as scams (e.g. "airdrop", "withdraw"), not linked to any user. | Improve scam-word detection. | Until a moderator removes them. |
| Automatic spam violations: user ID, time, and which rule matched (never the message itself). | Repeated spam within 48 hours leads to removal from the server. | 1 year, but only the last 48 hours count. |
| Modmail tickets: your user ID, when the ticket was opened and closed and by whom, and the reason for closing. The full conversation: your messages, staff replies (including who sent an anonymous reply), internal staff notes, attachment names and links, your display name at the time, and when each message was sent or edited. | Letting staff follow up on reports, appeals, and questions. | Deleted 1 year after the ticket closes, together with the staff thread and the transcript posted in Discord. Open tickets are kept while open. |
| Modmail blocks: user ID, the moderator who blocked, the reason, and when it ends. | Stopping abuse of modmail. | Until it ends or is lifted. |
| Saved modmail replies ("snippets") written by staff, with the author's ID. Not linked to any member. | Answering common questions quickly. | Until a moderator removes them. |
| Word, website, and invite lists maintained by moderators, with the ID of the moderator who added each entry. Not linked to any member. | Filtering scams and spam. | Until a moderator removes them. |
| Moderation actions taken through the bot, including warnings: moderator ID, the target (a user ID; or a channel or server ID for actions like a message purge or a raid response), the action, and the reason (which can include a timeout or ban duration). If a warning is revoked, who revoked it, when, and why. If a reason is changed, the previous reason, who changed it, and when. Which staff-channel message logged the action. Moderator notes about a member (context for other moderators; the member isn't told, and a removed note's text is erased). | Accountability, warning history for repeat offences, and appeal review. | 1 year. |
| Temporary bans: user ID, when the ban ends, the moderator, and the reason. | Lifting the ban automatically when it ends. | Until the ban ends or is lifted. |
| Member join and leave events: user ID and time. | Detecting raid waves and understanding server growth. | 90 days. |

The bot's operational logs can contain user and channel IDs. They are rotated and overwritten automatically, and are not archived.

## What we do not do

- We do not store the text, attachments, or images of messages posted in the server in a database or on disk. The only messages we save are modmail conversations, which you start by messaging the bot, as described above.
- We do not track presence, activity, or status.
- We do not sell, share, or rent data, and we do not use it for advertising.
- We do not use any data to train AI or machine-learning models. OCR uses Tesseract, an open-source engine that runs locally and only reads text. Nothing is sent to external AI services.

## Your choices and rights

Scam and spam checks apply to everyone in the server, because they protect the whole community. You can:

- **Ask what we hold about you, or ask us to delete it.** This covers moderation records, join/leave records, and modmail tickets. Contact the server moderators (modmail works for this too), or open an issue on the GitHub repository (do not post private details in a public issue). We may keep moderation records and modmail tickets needed to enforce an active ban or to handle an appeal.
- **Stop all processing** by leaving the server and not messaging the bot. The bot does not process anything outside the Arduino Discord server, except direct messages you choose to send it for modmail.

## Discord

Your use of Discord is also covered by [Discord's Privacy Policy](https://discord.com/privacy). The bot only uses data that Discord provides to bots, under Discord's [Developer Terms of Service](https://discord.com/developers/docs/policies-and-agreements/developer-terms-of-service) and [Developer Policy](https://discord.com/developers/docs/policies-and-agreements/developer-policy).

## Changes

If the bot starts processing new kinds of data, we will update this policy before that happens. The change history of this file is public in the repository.

## Contact

Message the moderators on the Arduino Discord server, or open an issue at [github.com/arduinodiscord/bot/issues](https://github.com/arduinodiscord/bot/issues).
