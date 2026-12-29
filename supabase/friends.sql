-- Friends. Run once in Supabase after schema.sql: SQL Editor > New query > paste > Run.
-- Nobody can read these tables directly. The functions below hand out only what each person may see:
-- a name, focus minutes per day, daily target and session length, and only once both people agree.

create table if not exists public.friend_profiles (
  user_id    uuid primary key references auth.users on delete cascade,
  code       text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  name       text not null check (char_length(name) between 1 and 24),
  minutes    int  not null default 15,
  target     int  not null default 60,
  days       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create table if not exists public.friend_links (
  from_id  uuid not null references public.friend_profiles (user_id) on delete cascade,
  to_id    uuid not null references public.friend_profiles (user_id) on delete cascade,
  accepted boolean not null default false,
  primary key (from_id, to_id),
  check (from_id <> to_id)
);
create index if not exists friend_links_to on public.friend_links (to_id);

alter table public.friend_profiles enable row level security;
alter table public.friend_links enable row level security;
revoke all on public.friend_profiles, public.friend_links from anon, authenticated;

create or replace function public.friend_save(p_name text, p_minutes int, p_target int, p_days jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if char_length(btrim(p_name)) not between 1 and 24 then raise exception 'Use a name of 1 to 24 characters.'; end if;
  if jsonb_typeof(p_days) is distinct from 'object' or length(p_days::text) > 6000 then raise exception 'Those stats could not be saved.'; end if;
  insert into public.friend_profiles as p (user_id, name, minutes, target, days)
  values (auth.uid(), btrim(p_name), p_minutes, p_target, p_days)
  on conflict (user_id) do update
    set name = excluded.name, minutes = excluded.minutes, target = excluded.target, days = excluded.days, updated_at = now();
end $$;

create or replace function public.friend_add(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  them uuid;
begin
  if not exists (select 1 from public.friend_profiles where user_id = me) then raise exception 'Choose a name first.'; end if;
  select user_id into them from public.friend_profiles
    where code = upper(regexp_replace(p_code, '[^0-9A-Za-z]', '', 'g'));
  if them is null then raise exception 'No one has that code. Check it and try again.'; end if;
  if them = me then raise exception 'That is your own code. Send it to a friend.'; end if;
  -- they already asked you, so this is a yes
  update public.friend_links set accepted = true where from_id = them and to_id = me;
  if found then return 'friends'; end if;
  if exists (select 1 from public.friend_links where from_id = me and to_id = them and accepted) then return 'friends'; end if;
  if (select count(*) from public.friend_links where from_id = me) >= 50 then raise exception 'You have reached 50 friend requests.'; end if;
  insert into public.friend_links (from_id, to_id) values (me, them) on conflict do nothing;
  return 'sent';
end $$;

-- true accepts a request sent to you. false declines, cancels or unfriends.
create or replace function public.friend_answer(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_accept then
    update public.friend_links set accepted = true where from_id = p_id and to_id = auth.uid();
  else
    delete from public.friend_links
      where (from_id = p_id and to_id = auth.uid()) or (from_id = auth.uid() and to_id = p_id);
  end if;
end $$;

create or replace function public.friend_leave()
returns void language sql security definer set search_path = '' as $$
  delete from public.friend_profiles where user_id = auth.uid();
$$;

create or replace function public.friend_board()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) from (
    select p.user_id as id, 'me'::text as state, p.name, p.code, p.minutes, p.target, p.days
      from public.friend_profiles p where p.user_id = auth.uid()
    union all
    select p.user_id, 'friend'::text, p.name, null::text, p.minutes, p.target, p.days
      from public.friend_links l
      join public.friend_profiles p on p.user_id = case when l.from_id = auth.uid() then l.to_id else l.from_id end
      where l.accepted and auth.uid() in (l.from_id, l.to_id)
    union all
    select p.user_id, case when l.to_id = auth.uid() then 'asked'::text else 'waiting'::text end, p.name, null::text, null::int, null::int, null::jsonb
      from public.friend_links l
      join public.friend_profiles p on p.user_id = case when l.from_id = auth.uid() then l.to_id else l.from_id end
      where not l.accepted and auth.uid() in (l.from_id, l.to_id)
  ) b;
$$;

revoke all on function public.friend_save(text, int, int, jsonb), public.friend_add(text), public.friend_answer(uuid, boolean), public.friend_leave(), public.friend_board() from public, anon;
grant execute on function public.friend_save(text, int, int, jsonb), public.friend_add(text), public.friend_answer(uuid, boolean), public.friend_leave(), public.friend_board() to authenticated;
notify pgrst, 'reload schema';
