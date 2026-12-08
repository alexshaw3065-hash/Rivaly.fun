"use client";

import { useState } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { USDC_MINT, USDC_DECIMALS, MIN_SOL_FOR_WITHDRAWAL, explorerTxUrl } from "@/lib/wallet/constants";
import { notifyWalletTransactionsChanged } from "@/lib/wallet/use-wallet-transactions";
import { reconcileWalletTransactions } from "@/lib/wallet/reconcile";
import { formatUsdc } from "@/lib/wallet/format";
import { useWallet } from "@/lib/wallet/wallet-context";
import { useDynamicState } from "@/lib/wallet/dynamic-bridge";
import { signSendDraft } from "@/lib/chain/sends";
import { elysiumTxUrl } from "@/lib/chain/config";
import { prepareElysiumWithdraw, submitElysiumWithdraw } from "@/app/wallet/elysium-withdraw-actions";
import { SlideToConfirm } from "@/components/ui/slide-to-confirm";

// Loose client-side sanity check (base58, right length) — not a substitute
// for real validation, just a friendlier failure than waiting on the chain
// to reject it. The transfer itself is the real gate.
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

// Raw RPC/wallet errors are unreadable ("Attempt to debit an account but
// found no record of a prior credit", "blockhash not found"). Money moving
// is the worst place to hand someone a stack trace, so translate the ones
// that actually happen and keep the original only as a last resort.
function readableError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes("insufficient") || lower.includes("no record of a prior credit")) {
    return "Not enough balance to cover this transfer and its network fee.";
  }
  if (lower.includes("blockhash")) {
    return "That took too long to confirm — try again.";
  }
  if (lower.includes("reject") || lower.includes("denied") || lower.includes("cancel")) {
    return "Transfer cancelled.";
  }
  if (lower.includes("source token account not found")) {
    return "This wallet doesn't hold any USDC yet.";
  }
  return raw;
}

// Signs with the wallet matching the user's own Rivaly address (see
// wallet-context.tsx) — never just whichever wallet Dynamic marked
// primary, which for a user with a second connected wallet would send from
// the wrong place. Calls Wallet.sendBalance() directly: a documented public
// method that builds the SPL transfer, creates the recipient's token
// account if needed, and signs with the user's own key. No Rivaly-side
// payout logic, and Rivaly is never in the money path.
export function WithdrawSheet({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { signingWallet, usdcBalance, solBalance, hasLoaded, status, chain, balanceAddress } = useWallet();
  // Elysium accounts withdraw without gas: their Elysium wallet signs, Rivaly's
  // relayer sends it and pays the fee (elysium-withdraw-actions.ts). Signing
  // only ever happens with the wallet whose balance is shown.
  const elysium = chain === "elysium";
  const evmWallet = useDynamicState().wallets.find((w) => w.isEvm && w.address.toLowerCase() === balanceAddress?.toLowerCase()) ?? null;
  const [toAddress, setToAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const amountNum = parseFloat(amount);
  const needsSol = !elysium && hasLoaded && solBalance < MIN_SOL_FOR_WITHDRAWAL;
  const walletReady = elysium ? !!evmWallet?.signTypedData && !!balanceAddress : !!signingWallet;
  const canSubmit =
    walletReady &&
    hasLoaded &&
    (elysium ? EVM_ADDRESS_RE.test(toAddress) : SOLANA_ADDRESS_RE.test(toAddress)) &&
    amountNum > 0 &&
    amountNum <= usdcBalance &&
    !sending;

  function handleClose() {
    setToAddress("");
    setAmount("");
    setSending(false);
    setError(null);
    setSignature(null);
    setNotice(null);
    onClose();
  }

  async function submitElysium() {
    if (!evmWallet?.signTypedData || !balanceAddress) return;
    const amountCents = Math.round(amountNum * 100);
    const prep = await prepareElysiumWithdraw(toAddress, amountCents);
    if (!prep.ok) throw new Error(prep.error);
    // The wallet signs only if the prepared send matches what was typed here.
    const sigs = await signSendDraft(prep.draft, { to: toAddress, amountCents, signer: balanceAddress }, evmWallet.signTypedData);
    const res = await submitElysiumWithdraw(prep.draft, sigs);
    if (!res.ok) {
      if (res.pending) {
        setNotice(res.error);
        onSuccess();
        return;
      }
      throw new Error(res.error);
    }
    setSignature(res.txHash);
    onSuccess();
  }

  async function submit() {
    if (!canSubmit) return;
    setSending(true);
    setError(null);
    setNotice(null);
    if (elysium) {
      try {
        await submitElysium();
      } catch (e) {
        setError(readableError(e));
      } finally {
        setSending(false);
      }
      return;
    }
    if (!signingWallet) return;
    try {
      const sig = await signingWallet.sendBalance({
        amount,
        toAddress,
        token: { address: USDC_MINT, decimals: USDC_DECIMALS },
      });
      if (!sig) throw new Error("No confirmation came back — check your wallet before retrying.");
      setSignature(sig);
      // Best-effort: the server reads the new transfer off the chain into
      // the history (nothing here is trusted from the client). The transfer
      // already succeeded, so a failed catch-up must never read as a failed
      // withdrawal; the next wallet visit reconciles again anyway.
      try {
        await reconcileWalletTransactions();
        notifyWalletTransactionsChanged();
      } catch {
        // History row missing for now is a cosmetic gap; the chain is the record.
      }
      onSuccess();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <BottomSheet open={open} onClose={handleClose} title="Withdraw">
      {signature ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <p className="text-body text-foreground">Sent {formatUsdc(amountNum)} USDC.</p>
          {elysium ? (
            elysiumTxUrl(signature) && (
              <a
                href={elysiumTxUrl(signature)!}
                target="_blank"
                rel="noopener noreferrer"
                className="text-body text-secondary underline hover:text-foreground"
              >
                View on Elysium Explorer
              </a>
            )
          ) : (
            <a
              href={explorerTxUrl(signature)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-body text-secondary underline hover:text-foreground"
            >
              View on Solana Explorer
            </a>
          )}
          <button
            onClick={handleClose}
            className="mt-2 rounded-control bg-foreground px-4 py-3 text-body font-medium text-background active:scale-[0.97]"
            style={{ transition: "transform 150ms ease-out" }}
          >
            Done
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <input
            value={toAddress}
            onChange={(e) => setToAddress(e.target.value.trim())}
            placeholder={elysium ? "Destination Elysium address (0x…)" : "Destination Solana address"}
            className="w-full rounded-control border border-line bg-surface px-4 py-3 tabular-nums text-body text-foreground placeholder:text-secondary focus:border-line-strong focus:outline-none"
            style={{ transition: "border-color 150ms ease" }}
          />
          <div>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              type="number"
              min="0"
              step="0.01"
              placeholder="Amount in USDC"
              className="w-full rounded-control border border-line bg-surface px-4 py-3 tabular-nums text-body-lg text-foreground placeholder:text-secondary focus:border-line-strong focus:outline-none"
              style={{ transition: "border-color 150ms ease" }}
            />
            <p className="mt-1 text-caption text-secondary">
              Available: {hasLoaded ? `${formatUsdc(usdcBalance)} USDC` : "checking…"}
            </p>
          </div>

          {elysium && <p className="text-caption text-secondary">No network fee — Rivaly covers it.</p>}
          {needsSol && (
            <p className="text-caption text-secondary">
              Solana charges a small network fee in SOL, and this wallet has none yet — send a little
              SOL to your deposit address first, or this transfer will fail.
            </p>
          )}
          {!elysium && !signingWallet && (
            <p className="text-caption text-secondary">
              {status === "loading"
                ? "Getting your wallet ready… this can take a few seconds on a slow connection."
                : status === "unavailable"
                  ? "Your wallet didn't load — check your connection and reopen this."
                  : "Your wallet needs to reconnect before it can sign. Sign out and back in, then try again."}
            </p>
          )}
          {elysium && !walletReady && (
            <p className="text-caption text-secondary">Getting your wallet ready… this can take a few seconds.</p>
          )}
          {error && <p className="text-caption text-no-ink">{error}</p>}
          {notice && <p className="text-caption text-secondary">{notice}</p>}

          {canSubmit ? (
            // Money leaves on a deliberate slide, not a stray tap.
            <SlideToConfirm
              label={`Withdraw $${amountNum.toFixed(2)}`}
              onConfirm={() => void submit()}
              track="var(--foreground)"
              knob="var(--background)"
              ink="var(--background)"
            />
          ) : (
            <button
              disabled
              className="h-14 rounded-control bg-foreground px-4 text-body-lg font-semibold text-background disabled:opacity-40"
            >
              {sending ? "Sending…" : "Confirm withdrawal"}
            </button>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
