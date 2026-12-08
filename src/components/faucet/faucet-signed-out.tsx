"use client";

import { Button } from "@/components/ui";
import { openAuthModal } from "@/lib/auth-modal-store";
import { FaucetMascot } from "./faucet-mascot";

export function FaucetSignedOut() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      <FaucetMascot mood="idle" size={132} />
      <div className="flex flex-col gap-2">
        <h1 className="text-title-1 font-display text-foreground">Top up your test wallet</h1>
        <p className="mx-auto max-w-xs text-body text-secondary">Sign in to top up your testnet wallet and start calling matches.</p>
      </div>
      <Button variant="primary" size="lg" onClick={() => openAuthModal({ next: "/faucet" })}>
        Sign in
      </Button>
    </div>
  );
}
