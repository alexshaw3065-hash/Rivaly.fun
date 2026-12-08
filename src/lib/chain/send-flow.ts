// Server-only. Gasless Elysium withdrawals (Phase 5, step 5f): the user signs,
// Rivaly's relayer submits through RivalyTransfers and pays the gas. Called by
// app/wallet/elysium-withdraw-actions.ts once it knows who the user is and
// which wallet is theirs.
//
//   prepare  fixes the destination, amount, nonce and deadline (sends.ts)
//   submit   the signed draft comes back; every field is re-checked against the
//            user's own wallet and this deployment's chain settings, the
//            signatures are verified, then the relayer sends it via the queue.
//
// Nothing is stored between the two: the user's signature covers every value
// that matters, so a tampered draft fails the signature check or the
// contract's. The queue key is the signed nonce, so a retried submit can never
// send twice (Permit2 would refuse a reused nonce anyway).

import type { Address, Hex } from "viem";
import type { createAdminClient } from "@/lib/supabase/admin";
import { chainConfig, UNITS_PER_CENT } from "./config.ts";
import { settleJob } from "./queue.ts";
import { chainReader, verifyUserSignature } from "./server.ts";
import { queueDeps } from "./stake-flow.ts";
import { usdcCents } from "./stakes.ts";
import {
  destinationProblem,
  draftSend,
  encodeSendCall,
  SendError,
  sendDraftFromJson,
  sendDraftToJson,
  sendMessages,
  type SendDraft,
  type SendSignatures,
} from "./sends.ts";

if (typeof window !== "undefined") {
  throw new Error("src/lib/chain/send-flow.ts must never be bundled for the browser.");
}

type Admin = ReturnType<typeof createAdminClient>;

export type PrepareSendResult = { ok: true; draft: unknown } | { ok: false; error: string };
export type SendResult = { ok: true; txHash: string } | { ok: false; error: string; pending?: boolean };

export const SEND_UNAVAILABLE = "Withdrawals aren't available right now — try again shortly.";
const RETRY = "Couldn't send that — try again.";

export async function prepareSend(wallet: Address, to: string, amountCents: number): Promise<PrepareSendResult> {
  const cfg = chainConfig();
  if (!cfg) return { ok: false, error: SEND_UNAVAILABLE };
  try {
    return { ok: true, draft: sendDraftToJson(await draftSend(chainReader(), cfg, wallet, to.trim(), amountCents)) };
  } catch (e) {
    if (e instanceof SendError) return { ok: false, error: e.message };
    console.error("[withdraw] prepare failed", e);
    return { ok: false, error: SEND_UNAVAILABLE };
  }
}

export async function submitSend(admin: Admin, userId: string, wallet: Address, draftJson: unknown, sigs: SendSignatures): Promise<SendResult> {
  const cfg = chainConfig();
  if (!cfg) return { ok: false, error: SEND_UNAVAILABLE };

  let draft: SendDraft;
  try {
    draft = sendDraftFromJson(draftJson);
  } catch {
    return { ok: false, error: RETRY };
  }
  // Every field the relayer will submit is checked against this user and this deployment.
  const t = draft?.transfer;
  const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
  if (
    draft?.chainId !== cfg.chain.id ||
    !same(draft.transfers, cfg.transfers) ||
    !same(draft.owner, wallet) ||
    !same(t?.token, cfg.usdc) ||
    typeof t.amount !== "bigint" ||
    typeof t.nonce !== "bigint" ||
    typeof t.deadline !== "bigint" ||
    t.amount <= BigInt(0) ||
    typeof draft.to !== "string" ||
    destinationProblem(cfg, wallet, draft.to) !== null
  ) {
    return { ok: false, error: RETRY };
  }
  if (Number(t.deadline) <= Date.now() / 1000) return { ok: false, error: "That took too long — tap Confirm again." };
  if (typeof sigs?.send !== "string") return { ok: false, error: "Your wallet didn't sign — try again." };

  const msgs = sendMessages(draft);
  const sigOk =
    (await verifyUserSignature(msgs.send, wallet, sigs.send as Hex)) &&
    (!msgs.usdcPermit || (typeof sigs.usdcPermit === "string" && (await verifyUserSignature(msgs.usdcPermit, wallet, sigs.usdcPermit as Hex))));
  if (!sigOk) return { ok: false, error: "Your wallet's signature didn't match — try again." };

  // A clear message beats a send the contract would refuse.
  const balance = await usdcCents(chainReader(), cfg, wallet);
  if (BigInt(balance) * UNITS_PER_CENT < t.amount) return { ok: false, error: "That's more than this wallet holds." };

  let data: Hex;
  try {
    data = encodeSendCall(draft, sigs);
  } catch {
    return { ok: false, error: RETRY };
  }

  const row = await settleJob(queueDeps(admin), {
    key: `withdraw:${wallet.toLowerCase()}:${t.nonce.toString(16)}`,
    role: "relayer",
    kind: "withdraw",
    to: cfg.transfers,
    data,
    userId,
    ref: { to: draft.to, amount_cents: Number(t.amount / UNITS_PER_CENT) },
  });
  if (row.status === "confirmed" && row.tx_hash) return { ok: true, txHash: row.tx_hash };
  if (row.status === "reverted" || row.status === "cancelled") {
    return { ok: false, error: "The withdrawal didn't go through — nothing left your wallet. Try again." };
  }
  return { ok: false, pending: true, error: "Your withdrawal is still confirming — your balance will update in a moment." };
}
