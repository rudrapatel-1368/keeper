# Keeper: project overview

Keeper is a daily focus tracker with a lighthouse theme. You start a session, the lighthouse beam lights up the counter, and the finished minutes go into your history. Sessions get longer as you finish them. It works on phone and laptop, with the same records on both once you sign in.

- **Live site:** https://trylightkeeper.vercel.app
- **Setup and the full session rules:** [README.md](README.md)
- **Instructions for AI coding tools:** [AGENTS.md](AGENTS.md)

## Pages

| Page | What it does |
|---|---|
| **Focus** | The timer and session length. Study history and today's to-do list sit below it. |
| **Today** | Today's focus time, the to-do list and planned sessions, with a boat sailing towards the daily target. Switch to Tomorrow to plan ahead. Late-start mode shows what still fits in the day. |
| **Goals** | Focus time against your week and month targets, with a boat for each, and the goals for each. |
| **Friends** | Swap codes, then compare focus time on a leaderboard. The top boats race across the scene. |
| **Profile** | Username, pixel icon, stats, account and connected apps. Opened from the icon at the top right. |

## How it fits together

- **The site** is plain HTML, CSS and JavaScript in `public/`. There is no framework, no package to install and no build step.
- **Records** are saved in the browser first, so Keeper works offline and without an account.
- **Supabase** handles accounts, sync and friends. Signed-in devices send their changes there and fetch the rest.
- **The Claude plugin** lets people use Keeper by talking to Claude. Its tools run as a Supabase Edge Function and read and write the same records as the site, signed in as that person. See [docs/plugin.md](docs/plugin.md).
- **Vercel** hosts `public/`. Every push to `main` goes live.

## Files

| File | Job |
|---|---|
| `public/index.html` | All the pages, in one document |
| `public/styles.css` | All the styling |
| `public/config.js` | Supabase address and publishable key, both meant to be public |
| `public/sw.js` | Lets the site open offline |
| `public/manifest.webmanifest` | Name and icons for adding Keeper to a home screen |
| `public/js/core.js` | The tracking rules: session length, totals, streaks, late start, ranking |
| `public/js/app.js` | Draws the pages and handles clicks and forms |
| `public/js/store.js` | Saves records in the browser |
| `public/js/sync.js` | Sign-in and sync with Supabase |
| `public/js/friends.js` | The Friends page |
| `public/js/scene.js` | The lighthouse |
| `public/js/voyage.js` | The boats on Today, Goals and Friends |
| `public/js/avatars.js` | The pixel icons |
| `public/connect.html`, `public/js/connect.js` | The page where someone allows or denies an app, such as Claude |
| `supabase/schema.sql` | The records table and who can read it |
| `supabase/friends.sql` | The tables and functions behind Friends |
| `supabase/plugin.sql` | What the database needs for connected apps |
| `supabase/functions/keeper-mcp/` | The tools Claude uses |
| `plugin/`, `.claude-plugin/` | The plugin people install, and the list Claude finds it in |
| `tools/build-core.mjs` | Copies the rules in `core.js` for the tools, and checks the copy is current |
| `tests/index.html` | Checks for the rules in `core.js` |
| `tests/plugin/` | Checks for the plugin, on a throwaway local Supabase |
| `docs/plugin.md` | How the plugin works, and what each tool does |
| `docs/plugin-deploy.md` | How to release the plugin, and how to undo it |

## Decisions already made

- **A session counts by itself only if Keeper is on screen when it ends.** Otherwise it asks. Before this, a timer started briefly and forgotten counted as finished.
- **Stopping early resets the count of three, not the session length.** Pausing resets nothing.
- **Totals are worked out from the sessions, not kept as separate records.** Only the daily totals shared with friends are sent as numbers. Removing a session corrects every total, and two devices with the same records always agree.
- **The newest edit wins** when two devices change the same record.
- **A day runs from 4am to 4am,** so late-night work belongs to the day it started in.
- **Friends must both agree.** They see only name, focus time per day, daily target and session length. To-do lists, plans and goals stay private.
- **Claude can do what the site can,** except create an account, sign in or out, or change a password. It never decides that someone finished a session: they have to say so.
- **Only Claude and apps on the person's own computer can connect.** Anyone can register an app with Supabase, so the connect page refuses the rest.
- **Each area has its own page,** with a navigation bar that stays at the top. A single long page felt too busy.
- **There are no notes, promises or drift tracking.** All three were built, then removed to keep Keeper focused. Old `promise` and `drift` records may still exist in people's data and are ignored.
- **Each colour has a job.** Yellow is for the main button and the lighthouse's light. Red marks the page you're on and your own boat. The history grid runs from pale yellow (a little) to red (daily target met).
- **Key numbers use the pixel font.** Everything else uses the plain one.

## What's next

To be filled in by the team.
