-- Test USDC faucet (testnet only — remove before mainnet: a cash top-up is a
-- sportsbook tactic). Accounts the Elysium switch covers can claim a fixed
-- amount of Test USDC to their Elysium wallet, from the Elysium welcome wallet
-- (ELYSIUM_WELCOME_KEY) — never escrow — sent through the transaction queue.
--
-- Rules (start_faucet_claim): admin switch (off by default), one claim per
-- account and per wallet per cooldown, a daily total cap, restricted accounts
-- excluded. A failed claim doesn't count. Sent from src/lib/grants/faucet.ts.

alter table public.platform_settings add column if not exists faucet_enabled boolean not null default false;
alter table public.platform_settings add column if not exists faucet_cents integer not null default 1000 check (faucet_cents between 0 and 10000);
alter table public.platform_settings add column if not exists faucet_cooldown_hours integer not null default 24 check (faucet_cooldown_hours between 1 and 720);
alter table public.platform_settings add column if not exists faucet_daily_cap_cents bigint not null default 50000 check (faucet_daily_cap_cents >= 0);

create table if not exists public.faucet_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  wallet text not null,
  cents bigint not null check (cents > 0),
  status text not null default 'pending' check (status in ('pending', 'sent', 'confirmed', 'failed')),
  tx_hash text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index if not exists faucet_claims_user_idx on public.faucet_claims (user_id, created_at desc);
create index if not exists faucet_claims_wallet_idx on public.faucet_claims (lower(wallet), created_at desc);
create index if not exists faucet_claims_day_idx on public.faucet_claims (created_at) where status <> 'failed';
create index if not exists faucet_claims_open_idx on public.faucet_claims (status) where status in ('pending', 'sent');
alter table public.faucet_claims enable row level security;
drop policy if exists faucet_claims_select_own on public.faucet_claims;
create policy faucet_claims_select_own on public.faucet_claims for select using (user_id = (select auth.uid()));

/**
 * Reserve a claim: checks every rule and writes a pending row, in one
 * transaction. Service role only. Raises a short reason when the user can't
 * claim right now.
 */
create or replace function public.start_faucet_claim(p_user uuid)
returns table(id uuid, wallet text, cents bigint)
language plpgsql security definer set search_path = public as $$
declare
  s platform_settings%rowtype;
  p profiles%rowtype;
  today bigint;
  since timestamptz;
  new_id uuid;
begin
  -- One lock for everyone: the daily cap and cooldowns must hold under concurrent taps.
  perform pg_advisory_xact_lock(hashtext('faucet'));
  select * into s from platform_settings where platform_settings.id;
  if not coalesce(s.faucet_enabled, false) or coalesce(s.faucet_cents, 0) <= 0 then raise exception 'faucet_off'; end if;
  select * into p from profiles where profiles.id = p_user;
  if not found then raise exception 'no_profile'; end if;
  if p.evm_wallet_address is null then raise exception 'no_wallet'; end if;
  if p.banned_at is not null or (p.suspended_until is not null and p.suspended_until > now()) then raise exception 'restricted'; end if;

  since := now() - make_interval(hours => s.faucet_cooldown_hours);
  if exists (select 1 from faucet_claims c where c.status <> 'failed' and c.created_at > since
             and (c.user_id = p_user or lower(c.wallet) = lower(p.evm_wallet_address))) then
    raise exception 'cooldown';
  end if;

  select coalesce(sum(c.cents), 0) into today from faucet_claims c
  where c.status <> 'failed' and c.created_at >= date_trunc('day', now());
  if today + s.faucet_cents > s.faucet_daily_cap_cents then raise exception 'daily_cap'; end if;

  insert into faucet_claims (user_id, wallet, cents) values (p_user, p.evm_wallet_address, s.faucet_cents)
  returning faucet_claims.id into new_id;
  return query select new_id, p.evm_wallet_address, s.faucet_cents::bigint;
end;
$$;
revoke execute on function public.start_faucet_claim(uuid) from public, anon, authenticated;
