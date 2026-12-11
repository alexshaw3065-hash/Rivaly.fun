"use client";

import { Button, EmptyState } from "@/components/ui";
import { openAuthModal } from "@/lib/auth-modal-store";
import type { ArenaTab } from "@/components/arena-screen";

// The Arena is for signed-in people: its feed is ranked around your rivals
// and your rooms, so there is nothing true to show a visitor. Signing in
// comes straight back to the tab they asked for.
export function ArenaSignedOut({ tab }: { tab: ArenaTab }) {
  return (
    <EmptyState
      className="py-20"
      title="Sign in to enter the Arena"
      body="Your feed is built around you: your rivals, your rooms and your leagues."
      action={
        <Button variant="primary" size="lg" onClick={() => openAuthModal({ next: tab === "feed" ? "/arena" : `/arena?tab=${tab}` })}>
          Sign in
        </Button>
      }
    />
  );
}
