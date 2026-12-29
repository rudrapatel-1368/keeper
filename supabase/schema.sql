-- Run once in Supabase: SQL Editor > New query > paste > Run.
create sequence if not exists public.records_rev;

create table if not exists public.records (
  user_id    uuid    not null default auth.uid() references auth.users on delete cascade,
  id         text    not null,
  kind       text    not null,
  data       jsonb   not null default '{}',
  updated_at bigint  not null,
  deleted    boolean not null default false,
  rev        bigint  not null default 0,
  primary key (user_id, id)
);
create index if not exists records_user_rev on public.records (user_id, rev);

-- The newest edit wins, whichever device happens to sync last.
create or replace function public.records_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.updated_at <= old.updated_at then
    return null;
  end if;
  new.rev := nextval('public.records_rev');
  return new;
end $$;

drop trigger if exists records_stamp on public.records;
create trigger records_stamp before insert or update on public.records
  for each row execute function public.records_stamp();

-- Each account can only reach its own rows.
alter table public.records enable row level security;
drop policy if exists "own rows: read" on public.records;
drop policy if exists "own rows: add" on public.records;
drop policy if exists "own rows: change" on public.records;
create policy "own rows: read"   on public.records for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows: add"    on public.records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows: change" on public.records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.records from anon;
grant select, insert, update on public.records to authenticated;
grant usage on sequence public.records_rev to authenticated;
