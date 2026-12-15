-- When the worker last read a live match's score from its provider. A match
-- stops being polled once its rooms are all refunded or settled, and the
-- worker itself can go to sleep; either way the row used to say "live" with an
-- old score for hours (Atalanta v Genoa, 14 Dec 2026). The app hides a live
-- match nobody has checked for a while (src/lib/stuck-match.ts). Display only:
-- settlement never reads it.

alter table public.matches add column if not exists live_checked_at timestamptz;
comment on column public.matches.live_checked_at is 'When the worker last read this live match''s score from its provider (written at most every few minutes). The app hides a live match nobody has checked for a while.';
