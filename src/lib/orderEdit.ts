import type { MarketMetadata, OpenOrderDTO, SubmitOrderParams } from "./apiClient";

// Quantities are fixed-point decimal strings, not binary floats. An
// already-filled fraction must not return as part of the replacement.
function units(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d{1,11}(?:\.\d{1,8})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(8, "0"));
}

function positive(value: unknown) {
  return (units(value) ?? 0n) > 0n;
}

export function remainingQuantity(order: Pick<OpenOrderDTO, "qty" | "filled">) {
  const total = units(order.qty);
  const filled = units(order.filled);
  if (total === null || filled === null || total <= filled) return "";
  const text = String(total - filled).padStart(9, "0");
  return (text.slice(0, -8) + "." + text.slice(-8)).replace(/\.?0+$/, "");
}

export function canEditOrder(o: OpenOrderDTO): boolean {
  if (!o || !o.id || !o.symbol || !["BUY", "SELL"].includes(o.side)
    || !["OPEN", "PARTIALLY_FILLED"].includes(o.status)
    || o.hasProtection !== false || o.groupId || o.groupRole
    || typeof o.reduceOnly !== "boolean" || !positive(o.price) || !remainingQuantity(o)) return false;
  if (o.type !== "LIMIT" && o.type !== "POST_ONLY" && !(o.type === "STOP" && positive(o.stopPrice))) return false;
  if (o.market === "SPOT") return !o.reduceOnly;
  return o.market === "FUTURES" && Number.isInteger(o.leverage) && Number(o.leverage) > 0
    && (o.marginMode === "ISOLATED" || o.marginMode === "CROSS");
}

export function canAmendOrder(o: OpenOrderDTO): boolean {
  return canEditOrder(o) && o.market === "SPOT" && o.type === "LIMIT" && Boolean(o.amendVersion);
}

export type EditInput = { price?: string; qty: string };

export function amendmentFields(o: OpenOrderDTO, edit: EditInput) {
  if (!canAmendOrder(o) || !o.amendVersion) throw new Error("This order does not support an in-place edit.");
  if (!edit.price || !positive(edit.price) || !positive(edit.qty)) throw new Error("Enter a positive limit price and remaining size.");
  return { symbol: o.symbol, market: o.market, orderId: o.id, version: o.amendVersion, price: edit.price, remaining: edit.qty };
}

export function replacementFields(o: OpenOrderDTO, edit: EditInput): Omit<SubmitOrderParams, "account" | "clientOrderId"> {
  if (!canEditOrder(o)) throw new Error("This order cannot be edited safely. Refresh open orders.");
  if (!positive(edit.price)) throw new Error("Enter a valid limit price. The order was not cancelled.");
  const qty = units(edit.qty);
  const remaining = units(remainingQuantity(o));
  if (!qty || !remaining || qty > remaining) {
    throw new Error("Enter a quantity no larger than the unfilled amount. The order was not cancelled.");
  }
  return {
    symbol: o.symbol, market: o.market, side: o.side, type: o.type,
    price: edit.price, qty: edit.qty,
    ...(o.type === "STOP" ? { stopPrice: o.stopPrice } : {}),
    ...(o.market === "FUTURES" ? {
      reduceOnly: o.reduceOnly, leverage: o.leverage, marginMode: o.marginMode,
    } : {}),
  };
}

export function checkEditMarket(o: OpenOrderDTO, edit: EditInput, rules?: MarketMetadata) {
  const qty = units(edit.qty);
  const price = units(edit.price);
  const tick = units(rules?.tickSize);
  const lot = units(rules?.lotSize);
  const dust = o.market === "SPOT" && o.side === "SELL";
  if (!rules || rules.market !== o.market || rules.symbol !== o.symbol || !o.type ||
    !rules.enabledOrderTypes.includes(o.type) || !qty || !price || !tick || !lot ||
    price % tick !== 0n || price > (units(rules.maxPrice) ?? 0n) ||
    qty > (units(rules.maxQuantity) ?? 0n) || (o.market === "SPOT" && qty % 100n !== 0n) ||
    (!dust && (qty % lot !== 0n || price * qty < (units(rules.minNotional) ?? 0n) * 100000000n))) {
    throw new Error("Check the price, quantity and market increments. The order was not cancelled.");
  }
}

export const sameFill = (a: string, b: string) => units(a) !== null && units(a) === units(b);
