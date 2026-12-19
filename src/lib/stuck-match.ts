import type { Match } from "./types";

// Matches whose feed has stopped, left out of every list of matches and out of
// room discovery (Home, Rooms, Arena, Search) so nobody sees a wrong score.
// Their rooms still open from their links and from Mine.
//
// 1. Still "scheduled" hours after kick-off: Big Balls has delivered results
//    5–18 hours late. Not upcoming, and not live or finished either.
// 2. "live", but nobody has read its score for a while: its rooms were all
//    refunded or settled (the worker only follows matches with a room), or
//    the worker is asleep. The worker stamps liveCheckedAt every few minutes.
// 3. "live" for longer than a match can last, whatever the stamp says.
const STUCK_AFTER_MS = 3 * 3600_000;
const UNCHECKED_AFTER_MS = 20 * 60_000;
// Extra time and penalties end within about 3 hours; an NFL game in overtime within about 4½.
const LONGEST_FOOTBALL_MS = 3.5 * 3600_000;
const LONGEST_NFL_MS = 5.5 * 3600_000;
const NFL_SPORT_ID = 6;

export function isStuckMatch(m: Pick<Match, "status" | "kickoffAt" | "sportId" | "liveCheckedAt">, now = Date.now()): boolean {
  const sinceKickoff = now - +new Date(m.kickoffAt);
  if (m.status === "scheduled") return sinceKickoff > STUCK_AFTER_MS;
  if (m.status !== "live") return false;
  if (m.liveCheckedAt && now - +new Date(m.liveCheckedAt) > UNCHECKED_AFTER_MS) return true;
  return sinceKickoff > (m.sportId === NFL_SPORT_ID ? LONGEST_NFL_MS : LONGEST_FOOTBALL_MS);
}
