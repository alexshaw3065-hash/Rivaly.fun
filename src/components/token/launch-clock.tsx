"use client";

import { useEffect, useSyncExternalStore } from "react";

const PARTS: [label: string, seconds: number, wrap: number][] = [
  ["Days", 86_400, 100],
  ["Hours", 3_600, 24],
  ["Minutes", 60, 60],
  ["Seconds", 1, 60],
];

const everySecond = (tick: () => void) => {
  const id = setInterval(tick, 250);
  return () => clearInterval(id);
};
const seconds = () => Math.floor(Date.now() / 1000);

/**
 * The time left until launch, on slanted panels cut like Rivaly's two sides.
 * The page around it already says the date in words, so the digits are hidden
 * from screen readers. Past zero it watches for the real address: a copy of
 * this page that has it carries data-live-token, and then we load that copy.
 */
export function LaunchClock({ at }: { at: string }) {
  const now = useSyncExternalStore(everySecond, seconds, () => null);
  const left = now === null ? null : Math.max(0, Math.floor(Date.parse(at) / 1000) - now);
  const due = left === 0;

  useEffect(() => {
    if (!due) return;
    const id = setInterval(async () => {
      try {
        const page = await (await fetch(window.location.pathname, { cache: "no-store" })).text();
        if (page.includes("data-live-token")) window.location.reload();
      } catch {
        // Offline for a moment: the next check tries again.
      }
    }, 15_000);
    return () => clearInterval(id);
  }, [due]);

  return (
    <>
      <div aria-hidden className="flex text-white">
        {PARTS.map(([label, size, wrap], i) => {
          const text = left === null ? "––" : String(Math.floor(left / size) % wrap).padStart(2, "0");
          return (
            <div key={label} className={`min-w-0 flex-1 ${i > 0 ? "-ml-2 lg:-ml-3" : ""}`}>
              <div
                className={`flex h-20 items-center justify-center font-display text-[clamp(2.25rem,11.5vw,2.75rem)] font-bold leading-none lg:h-28 lg:text-[4.25rem] ${
                  i === 3 ? "bg-no" : "bg-yes"
                } [--cut:14px] lg:[--cut:20px] ${
                  i === 0
                    ? "rounded-l-control pr-[calc(var(--cut)/2)] [clip-path:polygon(0_0,100%_0,calc(100%-var(--cut))_100%,0_100%)]"
                    : i === 3
                      ? "rounded-r-control pl-[calc(var(--cut)/2)] [clip-path:polygon(var(--cut)_0,100%_0,100%_100%,0_100%)]"
                      : "[clip-path:polygon(var(--cut)_0,100%_0,calc(100%-var(--cut))_100%,0_100%)]"
                }`}
              >
                {[...text].map((digit, place) => (
                  <span key={place} className="inline-flex h-[1.1em] w-[0.62em] items-center justify-center overflow-hidden">
                    <span key={digit} className="clock-digit">
                      {digit}
                    </span>
                  </span>
                ))}
              </div>
              <p className="mt-2 text-center text-label text-white/75">{label}</p>
            </div>
          );
        })}
      </div>
      <p role="status" className={due ? "mt-5 max-w-sm text-pretty text-body-lg font-semibold" : "sr-only"}>
        {due && "We’re launching now. Stay on this page and the real address will appear by itself."}
      </p>
    </>
  );
}
