import { submitAttachedOrder, type OrderResponse, type SubmitOrderParams } from "./apiClient";
import { submitWithIntent, type IntentOptions } from "./orderIntent";

export type AttachedOrderParams = Omit<SubmitOrderParams, "account" | "clientOrderId">;

export function submitAttachedWithIntent(
  account: string,
  parent: AttachedOrderParams,
  takeProfit?: AttachedOrderParams,
  stopLoss?: AttachedOrderParams,
  opts: IntentOptions = {},
) {
  const clean = (order: AttachedOrderParams) => {
    const { account: _account, clientOrderId: _id, ...fields } = order as SubmitOrderParams;
    return fields;
  };
  parent = clean(parent);
  takeProfit = takeProfit && clean(takeProfit);
  stopLoss = stopLoss && clean(stopLoss);
  return submitWithIntent(
    { kind: "attached", account, parent, takeProfit, stopLoss },
    (clientOrderId) => submitAttachedOrder(
      { ...parent, account, clientOrderId },
      takeProfit && { ...takeProfit, account },
      stopLoss && { ...stopLoss, account },
    ),
    opts,
  );
}

export function protectionTargetError(side: "buy" | "sell", reference: number, tp?: string, sl?: string) {
  for (const [target, label, above] of [
    [tp, "Take profit", side === "buy"],
    [sl, "Stop loss", side === "sell"],
  ] as const) {
    if (target === undefined) continue;
    const price = Number(target);
    if (!Number.isFinite(price) || price <= 0) return `${label} must be a positive price.`;
    if (!Number.isFinite(reference) || reference <= 0 || (above ? price <= reference : price >= reference)) {
      return `${label} must be ${above ? "above" : "below"} the entry price.`;
    }
  }
  return "";
}

export function protectionFeedback(result: OrderResponse, tp: boolean, sl: boolean) {
  if (!tp && !sl) return { pending: false, missing: [] };
  if (result.protectionPending && !result.takeProfitId && !result.stopLossId) {
    return { pending: true, missing: [] };
  }
  const missing = [];
  if (tp && !result.takeProfitId) missing.push("Take Profit");
  if (sl && !result.stopLossId) missing.push("Stop Loss");
  return { pending: false, missing };
}
