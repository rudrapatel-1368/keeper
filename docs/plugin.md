# The Claude plugin

Lets people with a Keeper account use Keeper by talking to Claude, in the Claude app and in Claude Code. To release it, follow [plugin-deploy.md](plugin-deploy.md).

## How it fits together

    Claude ── plugin/ (address + skills)
      │  OAuth sign-in ──> Supabase Auth ──> public/connect.html (Allow or Deny)
      │  tool calls, with the token
      ▼
    supabase/functions/keeper-mcp ── as the signed-in person ──> records, friend_* functions <── sync ── the Keeper site

- **The server** is an Edge Function that speaks MCP, the standard way to give Claude tools. It keeps nothing between requests and holds no secret key.
- **The data** is the same `records` rows the site uses. There is no second copy.
- **The rules** are `public/js/core.js` itself. `tools/build-core.mjs` copies it into the function, wrapped so that `Date` can be a stand-in that keeps local time in a named zone (`zoned-date.js`). Nothing process-wide changes, so requests can overlap.

## Files

| File | Job |
|---|---|
| `supabase/functions/keeper-mcp/server.ts` | Requests: discovery, sign-in check, tools, errors |
| `…/auth.ts` | Checks the token's signature, issuer, expiry, audience and that it's still allowed |
| `…/db.ts` | Reads, inserts, compare-and-write, friends functions |
| `…/keeper.ts` | One person's records, time zone and rules, and publishing to friends |
| `…/views.ts`, `tool.ts`, `errors.ts`, `config.ts` | Shared shapes and helpers |
| `…/core.gen.js` | Copy of `core.js`. Never edit it: run `node tools/build-core.mjs` |
| `…/tools/*.ts` | The tools |
| `public/connect.html`, `public/js/connect.js` | The page where a person allows or denies an app |
| `supabase/plugin.sql` | The token hook, and a rule that limits what connected apps can reach and save |
| `plugin/`, `.claude-plugin/marketplace.json` | The plugin and its listing |
| `tests/plugin/` | Tests, and the local stack they run on |

## Rules every tool follows

1. **Time zone.** From `time_zone` if given, else `zone` on the settings record, which the site saves. With neither, the tool returns an error asking for it. UTC is never assumed.
2. **Writing.** Read, merge, then write only if `updated_at` is still what was read (`Keeper.change`). If not, everything is read again and the checks run again, up to 5 times. A write that changed no row is never reported as success. The new `updated_at` is the larger of now and the old value plus 1.
3. **Removing** sets `deleted: true` and empties `data`, as the site does.
4. **Repeating.** Tools that add something accept an `id` chosen by the caller. The same `id` again returns what is already there with `created: false`.
5. **Results** follow a declared output schema, with ids, units in the field names, and the new state after a write.
6. **Errors** say what went wrong and what to do next. They never contain other people's text.
7. **Friends' totals** are sent after any change that affects them (`Keeper.publish`), only for people who joined Friends. If that fails, the change still stands and `friends_updated` is `failed`.
8. **Labels.** `destructive` means something is lost or can't be put back by the opposite call. Editing or ticking an item isn't, and removing one is.

## Tools

Every tool that needs to know the day also accepts `time_zone`. `status` means the whole result of `get_status`.

| Tool | Input | Result | Labels |
|---|---|---|---|
| `get_status` | | session, waiting sessions, next length, totals, streak | read |
| `get_history` | `from?`, `to?` (days, default the last 14, at most 366), `include_sessions?` (default true) | focused minutes per day with any, the total, sessions (newest 100, with `more_sessions`) | read |
| `get_settings` | | day start and end, targets in minutes, time zone and whether it's saved | read |
| `get_profile` | | name, icon, icons to choose from, total focus, sessions finished, streaks, session length, whether they joined Friends | read |
| `list_goals` | `period?`, `date?` (default today) | to-dos for that day and the next, that week's and month's goals, and unfinished to-dos from the day before | read |
| `list_plans` | `date?` (default today) | plans in the site's order, and for today what still fits (late start) | read |
| `start_session` | `title?` or `plan_id?`, `id?` | `session`, `created`, `status` | write |
| `pause_session`, `resume_session` | `session_id?` | `session`, `changed`, `status` | write, idempotent |
| `stop_session` | `session_id?` | `session`, `count_reset`, `status`, `friends_updated` | destructive, idempotent |
| `resolve_session` | `session_id`, `finished` | true counts it, false removes it: `session` or null, `status`, `friends_updated` | destructive, idempotent |
| `remove_session` | `session_id` | `removed`, `status`, `friends_updated`. Only finished or waiting ones, as on the site: removing a stopped one would undo the reset | destructive, idempotent |
| `set_session_length` | `minutes` (5 to 180, whole) | `changed`, `status`, `friends_updated`. Not during a session | write, idempotent |
| `add_goal` | `text` (140), `period`, `day?` (today or tomorrow, for to-dos), `id?` | `goal`, `created` | write |
| `update_goal` | `goal_id`, `text?`, `done?`, `day?` (today or tomorrow, to-dos only) | `goal` | write, idempotent |
| `remove_goal` | `goal_id` | `removed` | destructive, idempotent |
| `add_plan` | `title` (120), `day?` (today or tomorrow), `time?` (HH:MM), `id?` | `plan`, `created` | write |
| `update_plan` | `plan_id`, `title?`, `time?` (null clears it), `day?`, `done?` | `plan` | write, idempotent |
| `remove_plan` | `plan_id` | `removed` | destructive, idempotent |
| `update_settings` | `day_start?`, `day_end?`, `daily_target_minutes?` (5 to 1200), `weekly_target_minutes?` (30 to 8400), `monthly_target_minutes?` (30 to 36000) | the settings, `friends_updated` | write, idempotent |
| `update_profile` | `name?` (24), `icon?` | the profile, `friends_updated` | write, idempotent |
| `get_leaderboard` | `period?` (default week), `include_days?` | your code, places with name, minutes, streak, target, session length | read, open world |
| `list_friend_requests` | | requests received and sent, with ids | read, open world |
| `join_friends` | `name?` (default the profile name) | your code, name, `changed` | write, idempotent, open world |
| `add_friend` | `code` (16) | `sent` or `friends`, and the lists of requests | write, idempotent, open world |
| `answer_friend_request` | `person_id`, `accept` | what happened, and the lists of requests | destructive, idempotent, open world |
| `remove_friend` | `person_id` (a friend, or someone you asked) | `removed`, and the lists of requests | destructive, idempotent, open world |
| `leave_friends` | | `left` | destructive, idempotent, open world |

## Everything the site can do, and its tool

| On the site | Tool |
|---|---|
| Start a session, or one from a plan | `start_session` |
| Pause, resume | `pause_session`, `resume_session` |
| Stop early | `stop_session` |
| "Yes, count it" / "No, remove it" | `resolve_session` |
| Count by itself when it ends on screen | Not a choice someone makes. Claude can't see the screen, so it asks |
| Click a day in Study history, remove a session | `get_history`, `remove_session` |
| Change the session length | `set_session_length` |
| Add, edit, tick, untick, remove a to-do for today or tomorrow | `add_goal`, `update_goal`, `remove_goal` |
| Bring over unfinished to-dos from yesterday | `list_goals`, then `update_goal` with `day: today` |
| Add, edit, tick, untick, remove a week or month goal | `add_goal`, `update_goal`, `remove_goal` |
| Add, tick, untick, remove a planned session | `add_plan`, `update_plan`, `remove_plan` |
| Late start: what still fits, move the rest to tomorrow | `list_plans`, then `update_plan` with `day: tomorrow` |
| Settings and targets | `get_settings`, `update_settings` |
| Username, icon, stats | `get_profile`, `update_profile` |
| Join Friends, change your name there | `join_friends`, `update_profile` |
| See and copy your code, the leaderboard, friends' past 3 months | `get_leaderboard` |
| Add a friend by code | `add_friend` |
| Accept or decline a request | `list_friend_requests`, `answer_friend_request` |
| Cancel a request you sent, remove a friend | `remove_friend` |
| Stop sharing and leave | `leave_friends` |
| Sync now | Not needed: tools always use the server's records |
| Create an account, sign in or out, passwords, disconnect an app | Left out on purpose. Only the person does these, on the site |

## Sign-in

Supabase Auth is the OAuth 2.1 server. Apps register themselves, and PKCE is required.

1. A call without a valid token gets a `401` whose `WWW-Authenticate` header points to `<server>/.well-known/oauth-protected-resource`.
2. The app registers, then opens Supabase's authorize address, which sends the person to `connect.html?authorization_id=…`.
3. The page shows the app's name as text, where it returns to, and what it can read and change. It only offers Allow for apps that return to `claude.ai`, `claude.com` or this computer, because anyone can register an app under any name.
4. Each token carries the server's address as its audience, set by the hook in `plugin.sql`. The site's own tokens don't, so they don't work here.
5. The server also asks Supabase on every request whether the sign-in still stands, so **Disconnect** on the Profile page works at once.

What we checked: Supabase compares return addresses exactly, port included. Claude Code still works, because it registers the port it will use and keeps using it. Tested with real Claude Code: first sign-in, signing in again, and after access was withdrawn.

## Running the tests

They use a throwaway Supabase on your own computer with made-up accounts, never the live project. You need Docker, Node.js 22 or newer, the Supabase CLI and, for `site.test.mjs`, Playwright with Chromium.

In one terminal, start everything and leave it running:

```bash
node tests/plugin/stack.mjs up
```

In another:

```bash
node tools/build-core.mjs --check
```

```bash
node --test tests/plugin/*.test.mjs
```

After changing the tools, run `node tests/plugin/stack.mjs copy` before testing again. Changes in `public/` show up by themselves. `node tests/plugin/stack.mjs down` deletes it all.

## Known risks

- **A connected app's token also works on Supabase's own data address,** not only through the tools. Row level security limits it to that person's current records and the Friends functions, which is what they allowed. After a disconnect, that direct use can last until the token expires, up to an hour.
- **Supabase's OAuth server is in beta.**
- **The token hook runs on every sign-in,** the site's included. It passes the site's tokens through untouched, but turning it on before `plugin.sql` has run would stop everyone signing in.
- **Starting two sessions at the same moment.** `start_session` looks again after writing and gives way if another session began or was saved first. Two calls can't both stay, but in rare cases both give way and the person has to start again. An open Keeper page that hasn't synced yet can still start a second one, as two devices always could.
- **The newest edit wins, for a whole record.** If Claude changes something and the person changes the same item on an open page that hasn't synced yet (up to about 20 seconds), the page's version replaces Claude's. Two devices have always worked this way. The tools themselves never overwrite a change they haven't read.
