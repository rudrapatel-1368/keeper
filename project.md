# Keeper: project overview

Keeper is a daily focus tracker with a lighthouse theme. You start a session, the lighthouse beam lights up the counter, and the finished minutes go into your history. Sessions get longer as you finish them. It works on phone and laptop, with the same records on both once you sign in.

- **Live site:** https://trylightkeeper.vercel.app
- **Setup and the full session rules:** [README.md](README.md)
- **Instructions for AI coding tools:** [AGENTS.md](AGENTS.md)

## Pages

| Page | What it does |
|---|---|
| **Focus** | The timer and session length. Study history and today's to-do list sit below it. |
| **Today** | Today's promise and planned sessions, and tomorrow's promise. Late-start mode shows what still fits in the day. |
| **Goals** | Focus time against your day, week and month targets, with a boat for each. The to-do list is edited here, for today or tomorrow, along with week and month goals. |
| **Drifts** | The hours when you get distracted, from the drift button. |
| **Friends** | Swap codes, then compare focus time on a leaderboard. |
| **Profile** | Username, pixel icon, stats and account. Opened from the icon at the top right. |

## How it fits together

- **The site** is plain HTML, CSS and JavaScript in `public/`. There is no framework, no package to install and no build step.
- **Records** are saved in the browser first, so Keeper works offline and without an account.
- **Supabase** handles accounts, sync and friends. Signed-in devices send their changes there and fetch the rest.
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
| `public/js/voyage.js` | The boats on Goals |
| `public/js/avatars.js` | The pixel icons |
| `supabase/schema.sql` | The records table and who can read it |
| `supabase/friends.sql` | The tables and functions behind Friends |
| `tests/index.html` | Checks for the rules in `core.js` |

## Decisions already made

- **A session counts by itself only if Keeper is on screen when it ends.** Otherwise it asks. Before this, a timer started briefly and forgotten counted as finished.
- **Stopping early resets the count of three, not the session length.** Pausing resets nothing.
- **Totals are worked out from the sessions, not kept as separate records.** Only the daily totals shared with friends are sent as numbers. Removing a session corrects every total, and two devices with the same records always agree.
- **The newest edit wins** when two devices change the same record.
- **A day runs from 4am to 4am,** so late-night work belongs to the day it started in.
- **Friends must both agree.** They see only name, focus time per day, daily target and session length. Promises, plans, goals and drifts stay private.
- **Each area has its own page,** with a navigation bar that stays at the top. A single long page felt too busy.
- **There is no notes section.** Friends replaced it.

## What's next

To be filled in by the team.
