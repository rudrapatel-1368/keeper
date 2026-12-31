# Instructions for AI coding tools

Keeper is a static focus-tracking site with Supabase sync. Read [project.md](project.md) for what it does, what each file is for and which decisions are settled. Session rules are in [README.md](README.md).

## Run it

There is nothing to install or build. From the repo root:

    python -m http.server 5173 -d public

Site: http://localhost:5173

    python -m http.server 5174

Rule tests: http://localhost:5174/tests/. The page lists each check and ends with a summary.

`public/config.js` points at the live Supabase project. Signing in locally uses real accounts and real data, so test signed out unless the task is about sync.

## Where changes go

- Tracking rules go in `public/js/core.js`. Keep page and storage code out of it, and add a check to `tests/index.html` for each rule you change.
- Read and write records through `store.js` (`all`, `get`, `put`, `remove`). Don't touch `localStorage` records directly, or the change won't sync.
- Requests to Supabase go through `sync.js`.
- The Claude tools are in `supabase/functions/keeper-mcp/`. Read [docs/plugin.md](docs/plugin.md) first. Packages are allowed there and in `tests/plugin/`, but not in `public/`.
- Colours are CSS variables at the top of `styles.css`. The canvas scenes use the palette `C` in `scene.js`.

## Conventions

- Plain JavaScript modules only. Don't add a framework, package or build step unless asked.
- Work out totals, streaks and session length from the session records with the functions in `core.js`. The only length saved separately is one the user sets by hand (the `length` record).
- Use `dayKey()` for "which day is this?". Days run 4am to 4am, so the calendar date is wrong after midnight.
- Show the timer as hours:minutes:seconds, using `fmtClock()`.
- Put user text on the page with the `h()` helper or `textContent`, never `innerHTML`. Friends' names come from other people.
- Write interface text in short, plain sentences.
- Aim for buttons at least 44px tall, label controls for screen readers and respect `prefers-reduced-motion`.

## Don't break

- **Saved records.** People have real history in their browsers and in Supabase. Don't rename record kinds, fields or the `lh:` storage keys. New fields must be optional: sessions saved before `ask` existed still have to count.
- **Privacy.** Friends may see only name, focus time per day, daily target and session length. Keep row level security on.
- **Secrets.** The repo is public. The publishable key in `config.js` is fine. Never commit a Supabase `secret` or `service_role` key, or the database password.

## Before you finish

1. If you changed `core.js`, open the tests and check that they all pass. Then run `node tools/build-core.mjs`, so Claude's tools follow the same rules.
2. Try the change in a browser at laptop width and at about 375px wide, and check the console for errors.
3. If you changed anything in `public/`, raise the number in `CACHE` in `public/sw.js`. If you added, renamed or removed a file the site loads, update `FILES` there too. One wrong path stops the new version installing.
4. If you changed a file in `supabase/`, say so clearly. Pushing doesn't run it: someone has to run it in Supabase's SQL Editor, so it must be safe to run on the existing data.
5. If you changed the Claude tools, `plugin/`, `core.js`, `sync.js` or `connect.html`, run the plugin tests as described in `docs/plugin.md`.
6. Update `README.md` or `project.md` if they no longer match.

Every push to `main` goes live. Don't commit or push unless you're asked to.
