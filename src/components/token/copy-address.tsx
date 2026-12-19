"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/** The contract address in full (never shortened: people compare it) with one tap to copy. */
export function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-3 rounded-card bg-surface p-3 edge">
      <code className="min-w-0 flex-1 break-all text-label text-foreground">{address}</code>
      <Button
        size="md"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            // Clipboard blocked: the address is on screen in full to select by hand.
          }
        }}
      >
        <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      </Button>
    </div>
  );
}
