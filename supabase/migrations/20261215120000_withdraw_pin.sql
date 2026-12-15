-- A 4-digit withdrawal PIN. Off: both switches below start false, and while
-- they're off (or missing) withdrawals work exactly as before.
--
-- The PIN belongs to the account, not the phone. It reaches the database only
-- as a slow, salted, peppered hash (src/lib/withdraw-pin/hash.ts); the pepper
-- lives in the server's environment, never here, so a copy of this table
-- alone can't be used to guess anyone's PIN.
--
-- Everything that counts or spends is one locked row per account, so parallel
-- requests can't get extra guesses or use one approval twice. Times are the
-- database's clock, never the phone's.

create table if not exists public.withdraw_pins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  pin_hash text not null,
  salt text not null,
  -- Wrong PINs in a row since the last right one.
  failed_count integer not null default 0 check (failed_count between 0 and 3),
  -- Three wrong PINs: no withdrawals until this time.
  locked_until timestamptz,
  -- A changed PIN: no withdrawals until this time.
  withdraw_after timestamptz,
  -- When the identity check behind the current PIN was made. A later change
  -- needs a later check, so one check can't be used twice.
  proof_at timestamptz not null,
  -- The one withdrawal the last right PIN approved (a fingerprint of its
  -- address, amount and one-time nonce), until it's sent or runs out.
  approved_withdrawal text,
  approved_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.withdraw_pins enable row level security;
-- No policies: no client may read or write a PIN row, only the server.
revoke all on public.withdraw_pins from public, anon, authenticated;
grant select, insert, update, delete on public.withdraw_pins to service_role;

-- Where an account stands: 'none' (no PIN yet), 'waiting' (changed lately),
-- 'locked' (three wrong) or 'ready'. The salt is for hashing the PIN typed.
create or replace function public.withdraw_pin_state(p_user uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r withdraw_pins;
begin
  select * into r from withdraw_pins where user_id = p_user;
  if not found then return jsonb_build_object('state', 'none'); end if;
  if r.withdraw_after > now() then return jsonb_build_object('state', 'waiting', 'until', r.withdraw_after); end if;
  if r.locked_until > now() then return jsonb_build_object('state', 'locked', 'until', r.locked_until); end if;
  return jsonb_build_object('state', 'ready', 'salt', r.salt);
end;
$$;

-- Checks a PIN (already hashed) for one withdrawal. Right: approves that
-- withdrawal only, replacing any earlier approval. Wrong: counts it, and the
-- third in a row locks withdrawals for an hour. While locked or waiting the
-- PIN isn't even looked at.
create or replace function public.check_withdraw_pin(p_user uuid, p_hash text, p_withdrawal text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare r withdraw_pins; v_failed integer;
begin
  if coalesce(p_hash, '') = '' or coalesce(p_withdrawal, '') = '' then raise exception 'bad_request'; end if;
  select * into r from withdraw_pins where user_id = p_user for update;
  if not found then return jsonb_build_object('state', 'none'); end if;
  if r.withdraw_after > now() then return jsonb_build_object('state', 'waiting', 'until', r.withdraw_after); end if;
  -- clock_timestamp: a request that queued behind another one's lock must see
  -- the hour that one just started (now() is fixed when the request began).
  if r.locked_until > clock_timestamp() then return jsonb_build_object('state', 'locked', 'until', r.locked_until); end if;

  if r.pin_hash = p_hash then
    update withdraw_pins
      set failed_count = 0, locked_until = null,
          approved_withdrawal = p_withdrawal, approved_until = clock_timestamp() + interval '15 minutes',
          updated_at = now()
      where user_id = p_user;
    return jsonb_build_object('state', 'approved');
  end if;

  -- An hour that has run out starts the count again.
  v_failed := case when r.locked_until is not null then 1 else r.failed_count + 1 end;
  update withdraw_pins
    set failed_count = v_failed,
        locked_until = case when v_failed >= 3 then clock_timestamp() + interval '1 hour' end,
        approved_withdrawal = null, approved_until = null,
        updated_at = now()
    where user_id = p_user
    returning * into r;
  if v_failed >= 3 then return jsonb_build_object('state', 'locked', 'until', r.locked_until); end if;
  return jsonb_build_object('state', 'wrong', 'left', 3 - v_failed);
end;
$$;

-- Uses up an approval, once, for exactly the withdrawal it was given for.
create or replace function public.spend_withdraw_approval(p_user uuid, p_withdrawal text)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update withdraw_pins
    set approved_withdrawal = null, approved_until = null, updated_at = now()
    where user_id = p_user
      and approved_withdrawal = p_withdrawal
      and approved_until > now()
      and (locked_until is null or locked_until <= now())
      and (withdraw_after is null or withdraw_after <= now());
  return found;
end;
$$;

-- Saves a PIN after a fresh identity check. The first one works at once; a
-- changed one makes withdrawals wait 24 hours. Which of the two it is gets
-- decided here, so a change can never pass itself off as a first PIN. Asking
-- for a first PIN when there already is one changes nothing ('exists'): a
-- retry after a dropped connection must not start someone's 24 hours.
create or replace function public.set_withdraw_pin(p_user uuid, p_hash text, p_salt text, p_proof_at timestamptz, p_change boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare r withdraw_pins;
begin
  if coalesce(p_hash, '') = '' or coalesce(p_salt, '') = '' or p_proof_at is null then raise exception 'bad_request'; end if;
  insert into withdraw_pins (user_id, pin_hash, salt, proof_at)
    values (p_user, p_hash, p_salt, p_proof_at)
    on conflict (user_id) do nothing;
  if found then return jsonb_build_object('state', 'created'); end if;
  if p_change is not true then return jsonb_build_object('state', 'exists'); end if;

  update withdraw_pins
    set pin_hash = p_hash, salt = p_salt, proof_at = p_proof_at,
        failed_count = 0, locked_until = null,
        withdraw_after = now() + interval '24 hours',
        approved_withdrawal = null, approved_until = null,
        updated_at = now()
    where user_id = p_user and proof_at < p_proof_at
    returning * into r;
  if not found then return jsonb_build_object('state', 'proof_used'); end if;
  return jsonb_build_object('state', 'waiting', 'until', r.withdraw_after);
end;
$$;

revoke all on function public.withdraw_pin_state(uuid) from public, anon, authenticated;
revoke all on function public.check_withdraw_pin(uuid, text, text) from public, anon, authenticated;
revoke all on function public.spend_withdraw_approval(uuid, text) from public, anon, authenticated;
revoke all on function public.set_withdraw_pin(uuid, text, text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.withdraw_pin_state(uuid) to service_role;
grant execute on function public.check_withdraw_pin(uuid, text, text) to service_role;
grant execute on function public.spend_withdraw_approval(uuid, text) to service_role;
grant execute on function public.set_withdraw_pin(uuid, text, text, timestamptz, boolean) to service_role;

-- The switches, both off. WITHDRAW_PIN_PEPPER must be set on the server first:
-- with a switch on and no pepper, withdrawals refuse.
insert into public.feature_flags (key, enabled, description) values
  ('withdraw_pin_admins', false, 'Test mode: admins need their 4-digit PIN to withdraw. Set WITHDRAW_PIN_PEPPER on the server first.'),
  ('withdraw_pin', false, 'Everyone needs their 4-digit PIN to withdraw. Staking never asks for it. Set WITHDRAW_PIN_PEPPER on the server first.')
on conflict (key) do nothing;
