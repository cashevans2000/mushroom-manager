-- Mushroom Manager setup.
-- Paste all of this into Supabase's SQL Editor and press Run. It is safe to run again.

create table if not exists public.members (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  slot int check (slot in (1, 2)),
  joined_at timestamptz not null default now()
);

create table if not exists public.settings (
  id int primary key check (id = 1),
  names text[] not null default array['Partner 1', 'Partner 2'],
  split_bp int not null default 5000 check (split_bp between 0 and 10000),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.settings (id) values (1) on conflict do nothing;

-- One row per purchase, sale or usage. Grams are stored as milligrams,
-- money as cents, price per gram as thousandths of a dollar.
create table if not exists public.txns (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('purchase', 'sale', 'usage')),
  mg bigint not null check (mg > 0),
  cents bigint not null default 0 check (cents >= 0),
  mills bigint not null default 0 check (mills >= 0),
  at timestamptz not null,
  created_at timestamptz not null default now(),
  note text not null default '',
  label text not null default '',
  by_user uuid default auth.uid(),
  slot int,
  status text not null default 'active' check (status in ('active', 'reversed')),
  reversed_at timestamptz,
  reversed_by uuid,
  reversed_slot int,
  reverse_reason text,
  edits jsonb not null default '[]'::jsonb
);

-- The first two accounts that open the app become the partners. Nobody else gets in.
create or replace function public.is_partner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

create or replace function public.join_business() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then return true; end if;
  perform pg_advisory_xact_lock(7701);
  if (select count(*) from public.members) >= 2 then return false; end if;
  insert into public.members (user_id) values (auth.uid());
  return true;
end;
$$;

-- Inventory can never go below zero at any point in time, even when both
-- phones save at the same moment: every change waits its turn and is checked.
create or replace function public.check_inventory() returns trigger
language plpgsql security definer set search_path = public as $$
declare low bigint;
begin
  perform pg_advisory_xact_lock(7702);
  select min(bal) into low from (
    select sum(case when type = 'purchase' then mg else -mg end)
           over (order by at, created_at, id rows unbounded preceding) as bal
    from public.txns where status = 'active'
  ) s;
  if low < 0 then
    raise exception 'NOT_ENOUGH_INVENTORY';
  end if;
  return null;
end;
$$;
drop trigger if exists txns_inventory on public.txns;
create trigger txns_inventory after insert or update on public.txns
  for each statement execute function public.check_inventory();

alter table public.members enable row level security;
alter table public.settings enable row level security;
alter table public.txns enable row level security;

drop policy if exists "partners read members" on public.members;
create policy "partners read members" on public.members for select using (public.is_partner());
drop policy if exists "partners set own slot" on public.members;
create policy "partners set own slot" on public.members for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "partners read settings" on public.settings;
create policy "partners read settings" on public.settings for select using (public.is_partner());
drop policy if exists "partners change settings" on public.settings;
create policy "partners change settings" on public.settings for update
  using (public.is_partner()) with check (public.is_partner());

drop policy if exists "partners read txns" on public.txns;
create policy "partners read txns" on public.txns for select using (public.is_partner());
drop policy if exists "partners add txns" on public.txns;
create policy "partners add txns" on public.txns for insert with check (public.is_partner());
drop policy if exists "partners change txns" on public.txns;
create policy "partners change txns" on public.txns for update
  using (public.is_partner()) with check (public.is_partner());
-- There is no delete policy, so history can't be deleted from the app.

-- Live updates on both phones.
do $$
begin
  begin alter publication supabase_realtime add table public.txns; exception when others then null; end;
  begin alter publication supabase_realtime add table public.settings; exception when others then null; end;
  begin alter publication supabase_realtime add table public.members; exception when others then null; end;
end $$;
