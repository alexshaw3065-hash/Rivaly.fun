-- The Arena is for signed-in people: the feed is ranked around each person,
-- so visitors get a sign-in screen (src/app/arena/page.tsx). These are the
-- lists behind its three tabs; anon can no longer call them directly either.
-- A single shared post reads the posts table, not these, and stays open.

revoke execute on function public.arena_ranked(timestamptz, integer, integer, integer) from public, anon;
revoke execute on function public.arena_feed(text, uuid, timestamptz, uuid, integer) from public, anon;
revoke execute on function public.arena_leaderboard(text, text) from public, anon;
revoke execute on function public.league_table(uuid) from public, anon;
revoke execute on function public.suggested_rivals(integer) from public, anon;

grant execute on function public.arena_ranked(timestamptz, integer, integer, integer) to authenticated, service_role;
grant execute on function public.arena_feed(text, uuid, timestamptz, uuid, integer) to authenticated, service_role;
grant execute on function public.arena_leaderboard(text, text) to authenticated, service_role;
grant execute on function public.league_table(uuid) to authenticated, service_role;
grant execute on function public.suggested_rivals(integer) to authenticated, service_role;
