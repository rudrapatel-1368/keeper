# Releasing the Claude plugin

For whoever controls Supabase, GitHub and Vercel. Do the steps in this order. Allow about an hour, plus one check a day later.

Everything here was tested on a local Supabase, never on the live project. Menu names come from Supabase's documentation in December 2026 and may have moved. Supabase's OAuth server is still in beta.

**Steps that could affect people already signed in: 3, 4 and 6.** Each says how, and how to back out.

## Before you start

- You need the Owner or Administrator role on the Supabase project, and Node.js on your computer.
- In **Authentication > URL Configuration**, check that **Site URL** is exactly `https://trylightkeeper.vercel.app`. The Allow page opens at this address. If you have to change it, the links in sign-up emails change too.
- Pick a quiet time.

## 1. Run the SQL

In **SQL Editor > New query**, paste all of `supabase/plugin.sql` and press **Run**. It needs `schema.sql` and `friends.sql` to have been run before, which the live site already relies on.

It adds one function and one access rule, changes no saved records, and is safe to run twice. Nothing changes for anyone yet.

## 2. Test the function you just added

In a new query, run:

```sql
select public.keeper_token_hook('{"claims":{"iss":"https://x.supabase.co/auth/v1","aud":"authenticated"}}') -> 'claims' ->> 'aud' as site,
       public.keeper_token_hook('{"claims":{"iss":"https://x.supabase.co/auth/v1","aud":"authenticated","client_id":"a"}}') -> 'claims' ->> 'aud' as app;
```

`site` must be `authenticated`, and `app` must be `https://x.supabase.co/functions/v1/keeper-mcp`. **If not, stop here.**

## 3. Turn on the token hook (affects every sign-in)

**Authentication > Hooks > Add hook > Customize Access Token (JWT) Claims.** Choose type Postgres, schema `public`, function `keeper_token_hook`, and enable it.

From now on Supabase runs this function whenever anyone signs in or their session renews. It passes the site's own tokens through unchanged. If it were missing or broken, nobody could sign in or stay signed in, which is why steps 1 and 2 come first.

**Check straight away:** sign out of Keeper and back in. If that fails, turn the hook off. Sign-in works again at once.

## 4. Use a signing key the tools can check (may affect people signed in)

The tools accept only tokens signed with an asymmetric key: one that anyone can check but only Supabase can sign with. Newer projects have this already.

1. Open `https://pkrddmcclruhhtgqyeod.supabase.co/auth/v1/.well-known/jwks.json`. If you see a key with `"alg":"ES256"` or `"RS256"`, look in **Project Settings > JWT Keys** to see whether it is the **current** key. If it is, go to step 5.
2. If not, on that page press **Migrate JWT secret**, wait 20 minutes, then press **Rotate keys**.

Supabase says nobody is signed out by this. **Don't revoke the old key** as part of this release: revoking it too early does sign people out. To go back, move the old key to standby and rotate again.

## 5. Turn on the OAuth server

**Authentication > OAuth Server:**

- Enable the OAuth 2.1 server.
- **Authorization Path:** `/connect.html`
- **Allow dynamic registration:** on. Claude registers itself this way.

This doesn't affect people who are signed in. Anyone can now register an app, but it gets nothing until a person presses Allow, and Keeper's page only offers Allow for Claude and for apps on the person's own computer.

## 6. Put the tools online, then the site

From a copy of the `plugin-feature` branch, in the repo's main folder:

```bash
npx supabase@3.8.0 login
```

```bash
npx supabase@3.8.0 functions deploy keeper-mcp --no-verify-jwt --use-api --remote=pkrddmcclruhhtgqyeod
```

`--no-verify-jwt` is needed and safe. The function checks every token itself, and has to answer people who haven't signed in yet so Claude knows where to send them. **Never run `supabase config push` or `supabase db push`** from this repo: they could overwrite the live settings. The function needs no secrets.

Then merge `plugin-feature` into `main`. Vercel puts the site live by itself.

**What people signed in will notice:** nothing, apart from a "Connected apps" list on Profile once they connect one. After its next sync, each browser saves its time zone name on the settings record. Open tabs pick up the new version when reloaded.

## 7. Check the live version

Use a test account, not a real person's.

1. ```bash
   curl -i -X POST https://pkrddmcclruhhtgqyeod.supabase.co/functions/v1/keeper-mcp
   ```
   Expect `401` and a `www-authenticate` line ending in `/keeper-mcp/.well-known/oauth-protected-resource"`.
2. ```bash
   curl https://pkrddmcclruhhtgqyeod.supabase.co/functions/v1/keeper-mcp/.well-known/oauth-protected-resource
   ```
   Expect `"resource":"https://pkrddmcclruhhtgqyeod.supabase.co/functions/v1/keeper-mcp"`, with no slash at the end.
3. ```bash
   curl https://pkrddmcclruhhtgqyeod.supabase.co/.well-known/oauth-authorization-server/auth/v1
   ```
   Expect a `registration_endpoint`. If this is a 404, try `/auth/v1/.well-known/openid-configuration` at the same address. Claude tries both.
4. Open https://trylightkeeper.vercel.app/connect.html. Expect Keeper's page saying the request is missing.
5. Sign in on the site with the test account, and add a to-do. It must still sync.
6. **Claude Code:** run `/plugin marketplace add rudrapatel-1368/keeper`, then `/plugin install keeper@keeper`, then `/mcp` to sign in. Ask "How am I doing on Keeper today?"
7. **The Claude app:** install the plugin as below. Ask it to start a session, and see it appear on the site within about 20 seconds.
8. On Keeper's Profile page, disconnect Claude. The next question to Claude must fail and ask to connect again.
9. A day later, look at **Edge Functions > keeper-mcp > Logs** and **Authentication > Logs** for repeated errors.

Steps 6 and 7 are the first time the real Claude app meets the live server. That couldn't be tested beforehand, so don't announce the plugin until they pass.

## How people install it

**In the Claude app** (web or desktop; it then works on the phone too): **Plugins**, or **Customize > Plugins**, then **Add > Add marketplace**, enter `rudrapatel-1368/keeper`, choose **keeper** and **Add**. Then connect Keeper under the plugin's **Connectors**. Anthropic's help pages say plugins work on all plans. On Team and Enterprise, an Owner decides whether members may add their own.

**In Claude Code:** the commands in step 6 of the checks. Claude Code itself needs a paid plan.

**Without the plugin,** as a custom connector (the tools, but not the skills): **Customize > Connectors > Add > Add custom connector**, and enter `https://pkrddmcclruhhtgqyeod.supabase.co/functions/v1/keeper-mcp`. This works on all plans, but Free allows only one custom connector. On Team and Enterprise, an Owner adds it under **Organization settings > Connectors**.

## Later changes

- **The tools:** deploy the function again.
- **`public/js/core.js`:** run `node tools/build-core.mjs`, then deploy the function again. Otherwise Claude and the site would count differently.
- **The plugin or its skills:** raise `version` in `plugin/.claude-plugin/plugin.json`, or people won't get the update.

## Undo everything

In this order. No step touches anyone's sessions, to-dos, plans or goals.

1. **Turn the token hook off** (Authentication > Hooks). Do this before removing its function, or nobody can sign in.
2. **Turn the OAuth server off** (Authentication > OAuth Server). Apps can no longer connect or renew. A token already given out can work on the database directly for up to an hour.
3. **Remove the tools:**
   ```bash
   npx supabase@3.8.0 functions delete keeper-mcp --remote=pkrddmcclruhhtgqyeod
   ```
   This stops the plugin at once for everyone.
4. **Undo the merge:** on GitHub, use **Revert** on the merged pull request, or run `git revert -m 1` with the merge commit's id, and push. When reverting, raise `CACHE` in `public/sw.js` to a number higher than both versions, rather than back to the old one.
5. **Remove the SQL,** only after step 1:
   ```sql
   drop policy if exists "connected apps: current kinds only" on public.records;
   drop function if exists public.keeper_token_hook(jsonb);
   ```
   Skip the first line if any app token could still be valid, which means within an hour of step 2.
6. Leave the signing key as it is. The site works with it.

The time zone saved on settings records can stay. The older site ignores it.
