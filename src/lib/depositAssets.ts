// The platform's deposit allowlist: which (asset, chain) combinations are
// permitted at all. This is a product/compliance restriction, independent of
// which chains actually have a working on-chain listener today (only
// Avalanche has one — see Dex-Backend's internal/chain.Listener) — the
// allowlist says what's ALLOWED to be offered; TransferDialog additionally
// checks isChainLive() before letting a deposit actually submit.
//
// - BI2XUSD and BI2X: Avalanche only. Both are the platform's own assets with
//   no independent existence on any other chain (BI2XUSD is pegged 1:1 to
//   USDT internally; BI2X only trades on this exchange) — allowing them on
//   BEP20/ERC20/etc. would create a token that doesn't actually exist there.
// - USDT and USDC: real, widely-bridged stablecoins, allowed across the
//   chains they actually circulate on.
export type Chain = "BEP20" | "ERC20" | "AVAX" | "TON" | "TRC20" | "Polygon" | "Arbitrum";
export type DepositAsset = "USDT" | "USDC" | "BI2XUSD" | "BI2X";

export const ALL_CHAINS: Chain[] = ["BEP20", "ERC20", "AVAX", "TON", "TRC20", "Polygon", "Arbitrum"];

export const DEPOSIT_ALLOWLIST: Record<DepositAsset, Chain[]> = {
  BI2XUSD: ["AVAX"],
  BI2X: ["AVAX"],
  USDT: ["BEP20", "ERC20", "AVAX", "TON", "TRC20", "Polygon", "Arbitrum"],
  USDC: ["BEP20", "ERC20", "AVAX", "TON", "TRC20", "Polygon", "Arbitrum"],
};

export const DEPOSIT_ASSETS = Object.keys(DEPOSIT_ALLOWLIST) as DepositAsset[];

export function chainsFor(asset: string): Chain[] {
  return DEPOSIT_ALLOWLIST[asset as DepositAsset] ?? [];
}

export function isDepositAllowed(asset: string, chain: string): boolean {
  return chainsFor(asset).includes(chain as Chain);
}

// isDepositLive: of the allowed (asset, chain) combinations above, which one
// this build can actually submit a real on-chain deposit for right now.
//
// USDC and USDT on Avalanche are both real: the deployed DexVault contract
// has both token addresses registered via its owner-only setSupportedToken
// call (confirmed directly on-chain via supportedTokens(address) — see
// dex-contracts/scripts/registerDepositTokens.js, which performed that
// registration), and Dex-Backend's chain.Listener reads the real deposited
// token from each Deposit event instead of hardcoding one (see its
// DepositTokenLabels). Every other allowed combination — including
// BI2XUSD/BI2X on Avalanche itself — has no deployed contract/listener
// path behind it yet.
//
// Keeping this as a pair-level check (not a per-chain flag) means turning
// on the next real combination later — say BI2XUSD on Avalanche, once a
// BI2XUSD-specific vault path exists — is adding one line here, not
// restructuring this function's shape.
export function isDepositLive(asset: string, chain: string): boolean {
  return (asset === "USDC" || asset === "USDT") && chain === "AVAX";
}
