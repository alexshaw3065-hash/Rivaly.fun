-- The testers' list on the landing page (testnet only): the first 20 emails
-- get in, then the list closes itself. No client can read or write it; the
-- server adds people through join_testers(). Each network (hashed IP, never
-- stored raw) can add at most 5 a day, so one person can't take every place
-- and people sharing a mobile network still can.

create table if not exists public.testers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) between 5 and 254),
  ip_hash text,
  created_at timestamptz not null default now()
);
alter table public.testers enable row level security;
revoke all on public.testers from anon, authenticated;

-- 'in' (added, or already on the list), 'full', or 'slow' (too many from one network today).
create or replace function public.join_testers(p_email text, p_ip_hash text)
returns text
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('testers'));
  if exists (select 1 from testers where email = lower(p_email)) then return 'in'; end if;
  if (select count(*) from testers) >= 20 then return 'full'; end if;
  if p_ip_hash is not null and (select count(*) from testers where ip_hash = p_ip_hash and created_at > now() - interval '24 hours') >= 5 then return 'slow'; end if;
  insert into testers (email, ip_hash) values (lower(p_email), p_ip_hash);
  return 'in';
end;
$$;
revoke execute on function public.join_testers(text, text) from public, anon, authenticated;
grant execute on function public.join_testers(text, text) to service_role;
