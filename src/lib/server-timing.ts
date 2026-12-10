// Server-side step timing for the slow paths (preparing and sending a stake,
// the sign-in account setup). Measures only: each mark() records how long
// since the previous mark, done() writes one log line. No behaviour changes,
// no personal data (step names and milliseconds only).
//
//   [server-timing] stake-submit auth=120 claim=45 verify=8 ... total=4210 ok=yes

export interface StepTimer {
  /** Time since the previous mark (or the start), under `name`. Repeated names add up. */
  mark(name: string): void;
  /** Adds `ms` under `name` without moving the clock (for time measured elsewhere). */
  add(name: string, ms: number): void;
  /** Writes the line once; later calls do nothing. */
  done(ok: boolean, extra?: Record<string, string | number>): void;
}

export function stepTimer(label: string): StepTimer {
  const started = performance.now();
  let last = started;
  const parts = new Map<string, number>();
  let finished = false;
  const bump = (name: string, ms: number) => parts.set(name, (parts.get(name) ?? 0) + ms);
  return {
    mark(name) {
      const now = performance.now();
      bump(name, now - last);
      last = now;
    },
    add(name, ms) {
      bump(name, ms);
    },
    done(ok, extra) {
      if (finished) return;
      finished = true;
      const steps = [...parts].map(([k, v]) => `${k}=${Math.round(v)}`).join(" ");
      const more = extra ? " " + Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(" ") : "";
      console.log(`[server-timing] ${label} ${steps} total=${Math.round(performance.now() - started)} ok=${ok ? "yes" : "no"}${more}`);
    },
  };
}
