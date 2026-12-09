"use client";

import { useState } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { formatUsdc } from "@/lib/wallet/format";
import { useWallet } from "@/lib/wallet/wallet-context";
import { useDynamicState } from "@/lib/wallet/dynamic-bridge";
import { signSendDraft } from "@/lib/chain/sends";
import { elysiumTxUrl } from "@/lib/chain/config";
import { prepareElysiumWithdraw, submitElysiumWithdraw } from "@/app/wallet/elysium-withdraw-actions";
import { SlideToConfirm } from "@/components/ui/slide-to-confirm";

// Loose client-side sanity check — not a substitute for real validation,
// just a friendlier failure than waiting on the chain to reject it. The
// server and the contract are the real gate.
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

// Raw wallet errors are unreadable. Money moving is the worst place to hand
// someone a stack trace, so translate the ones that actually happen and keep
// the original only as a last resort.
function readableError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes("insufficient")) {
    return "Not enough balance for this transfer.";
  }
  if (lower.includes("reject") || lower.includes("denied") || lower.includes("cancel")) {
    return "Transfer cancelled.";
  }
  return raw;
}

// Withdrawals are gasless: the user's Elysium wallet signs the send, Rivaly's
// relayer submits it and pays the fee (elysium-withdraw-actions.ts). Signing
// only ever happens with the wallet whose balance is shown — never just
// whichever wallet Dynamic marked primary.
export function WithdrawSheet({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { usdcBalance, hasLoaded, balanceAddress } = useWallet();
  const evmWallet = useDynamicState().wallets.find((w) => w.isEvm && w.address.toLowerCase() === balanceAddress?.toLowerCase()) ?? null;
  const [toAddress, setToAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const amountNum = parseFloat(amount);
  const walletReady = !!evmWallet?.signTypedData && !!balanceAddress;
  const canSubmit =
    walletReady &&
    hasLoaded &&
    EVM_ADDRESS_RE.test(toAddress) &&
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
    try {
      await submitElysium();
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
          {elysiumTxUrl(signature) && (
            <a
              href={elysiumTxUrl(signature)!}
              target="_blank"
              rel="noopener noreferrer"
              className="text-body text-secondary underline hover:text-foreground"
            >
              View on Elysium Explorer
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
            placeholder="Destination Elysium address (0x…)"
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

          <p className="text-caption text-secondary">No network fee — Rivaly covers it.</p>
          {!walletReady && (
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
