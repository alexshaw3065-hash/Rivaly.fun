-- Faucet by address (testnet only): paste an Elysium wallet address, no
-- sign-in. The address must be a Rivaly account's Elysium wallet. On top of
-- the per-account / per-wallet cooldown and the daily total cap, each network
-- (hashed IP, never stored raw) gets at most faucet_ip_daily top-ups a day, so
-- one person can't farm it with many accounts.

alter table public.platform_settings add column if not exists faucet_ip_daily integer not null default 3 check (faucet_ip_daily between 1 and 100);
alter table public.faucet_claims add column if not exists ip_hash text;
create index if not exists faucet_claims_ip_idx on public.faucet_claims (ip_hash, created_at desc) where ip_hash is not null;

drop function if exists public.start_faucet_claim(uuid);

create or replace function public.start_faucet_claim(p_wallet text, p_ip_hash text)
returns table(id uuid, user_id uuid, wallet text, cents bigint)
language plpgsql security definer set search_path = public as $$
declare
  s platform_settings%rowtype;
  p profiles%rowtype;
  n int;
  today bigint;
  since timestamptz;
  new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('faucet'));
  select * into s from platform_settings where platform_settings.id;
  if not coalesce(s.faucet_enabled, false) or coalesce(s.faucet_cents, 0) <= 0 then raise exception 'faucet_off'; end if;

  select count(*) into n from profiles where lower(evm_wallet_address) = lower(p_wallet);
  if n <> 1 then raise exception 'unknown_wallet'; end if;
  select * into p from profiles where lower(evm_wallet_address) = lower(p_wallet);
  if p.banned_at is not null or (p.suspended_until is not null and p.suspended_until > now()) then raise exception 'restricted'; end if;

  since := now() - make_interval(hours => s.faucet_cooldown_hours);
  if exists (select 1 from faucet_claims c where c.status <> 'failed' and c.created_at > since
             and (c.user_id = p.id or lower(c.wallet) = lower(p.evm_wallet_address))) then
    raise exception 'cooldown';
  end if;

  if p_ip_hash is not null and (select count(*) from faucet_claims c where c.ip_hash = p_ip_hash and c.status <> 'failed'
                                and c.created_at > now() - interval '24 hours') >= s.faucet_ip_daily then
    raise exception 'ip_limit';
  end if;

  select coalesce(sum(c.cents), 0) into today from faucet_claims c
  where c.status <> 'failed' and c.created_at >= date_trunc('day', now());
  if today + s.faucet_cents > s.faucet_daily_cap_cents then raise exception 'daily_cap'; end if;

  insert into faucet_claims (user_id, wallet, cents, ip_hash) values (p.id, p.evm_wallet_address, s.faucet_cents, p_ip_hash)
  returning faucet_claims.id into new_id;
  return query select new_id, p.id, p.evm_wallet_address, s.faucet_cents::bigint;
end;
$$;
revoke execute on function public.start_faucet_claim(text, text) from public, anon, authenticated;
