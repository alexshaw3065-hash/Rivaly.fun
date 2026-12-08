"use client";

import { useCurrentUser } from "@/components/current-user-provider";
import { useWalletTransactions } from "@/lib/wallet/use-wallet-transactions";
import { USDC_DECIMALS } from "@/lib/wallet/constants";
import { formatUsdc } from "@/lib/wallet/format";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// Real users: every row here has a real on-chain tx_signature (linked out
// to its chain's explorer) — nothing to trust blindly, it's independently
// checkable. The list is reconciled against the chain on load (see
// reconcile.ts), so deposits sent straight to the receive address show up
// here too, along with any transfer made from the wallet outside Rivaly.
export function WalletHistory() {
  const profile = useCurrentUser();
  const history = useWalletTransactions(profile);

  if (!history.isReal) {
    return (
      <div className="mt-4 rounded-control border border-line bg-surface p-6 text-center">
        <p className="text-body text-secondary">Your history shows up here as soon as your wallet is ready.</p>
      </div>
    );
  }

  if (history.transactions.length === 0) {
    return (
      <div className="mt-4 rounded-control border border-line bg-surface p-6 text-center">
        <p className="text-body text-secondary">
          Nothing here yet. Every deposit and withdrawal shows up with a link to verify it on-chain.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-4 flex flex-col divide-y divide-line rounded-control border border-line bg-surface">
      {history.transactions.map((tx) => {
        const positive = tx.type === "deposit";
        const amount = tx.amountMicros / 10 ** USDC_DECIMALS;
        return (
          <a
            key={tx.id}
            href={tx.href ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between px-4 py-4 hover:bg-surface-elevated"
            style={{ transition: "background-color 150ms ease" }}
          >
            <div className="min-w-0">
              <p className="text-body text-foreground">{tx.label}</p>
              <p className="mt-0.5 truncate tabular-nums text-caption text-secondary">{formatDate(tx.createdAt)}</p>
            </div>
            <p
              className="shrink-0 tabular-nums text-body font-medium"
              style={{ color: positive ? "var(--money)" : "var(--foreground)" }}
            >
              {positive ? "+" : "−"}
              {formatUsdc(amount)}
            </p>
          </a>
        );
      })}
    </div>
  );
}
