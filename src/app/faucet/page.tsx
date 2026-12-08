import { getCurrentProfile } from "@/lib/supabase/current-user";
import { pageMeta } from "@/lib/seo";
import { FaucetClient } from "@/components/faucet/faucet-client";
import { FaucetSignedOut } from "@/components/faucet/faucet-signed-out";
import { faucetState } from "./state";

// Test USDC faucet — testnet only, remove before mainnet (a cash top-up is a
// sportsbook tactic). One screen, one action: top up, then come back later.

export const metadata = pageMeta({
  title: "Test USDC faucet",
  description: "Top up your Rivaly testnet wallet with Test USDC to try social prediction rooms. Test money only — it has no value.",
  path: "/faucet",
  noindex: true,
});

export default async function FaucetPage() {
  const me = await getCurrentProfile();
  return (
    <main className="mx-auto flex min-h-[calc(100dvh-8rem)] max-w-md flex-col px-4 pb-12 pt-6 md:pt-16">
      {!me ? (
        <FaucetSignedOut />
      ) : !me.elysium ? (
        <FaucetClient state={null} />
      ) : (
        <FaucetClient state={await faucetState(me.id)} />
      )}
    </main>
  );
}
