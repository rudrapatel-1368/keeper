-- The Claude plugin. Run once in Supabase after schema.sql and friends.sql: SQL Editor > New query > paste > Run.
-- Safe to run again. Then turn the hook on: see docs/plugin-deploy.md.

-- Names Keeper's tool server as the audience of tokens made for connected apps, so the server can refuse any other token.
-- Supabase runs this for every sign-in and renewal, so it does nothing at all to the site's own tokens.
create or replace function public.keeper_token_hook(event jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when coalesce(event #>> '{claims,client_id}', '') = '' then event
    else jsonb_set(event, '{claims,aud}', to_jsonb(regexp_replace(event #>> '{claims,iss}', '/auth/v1/?$', '') || '/functions/v1/keeper-mcp'))
  end;
$$;
revoke all on function public.keeper_token_hook(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.keeper_token_hook(jsonb) to supabase_auth_admin;

-- Connected apps reach only the kinds of record Keeper uses today, not the old promise and drift ones.
-- The site's own tokens have no client_id, so nothing changes for them.
drop policy if exists "connected apps: current kinds only" on public.records;
create policy "connected apps: current kinds only" on public.records as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'client_id') is null or kind in ('session', 'goal', 'plan', 'settings', 'length', 'profile'))
  with check ((select auth.jwt() ->> 'client_id') is null or kind in ('session', 'goal', 'plan', 'settings', 'length', 'profile'));
