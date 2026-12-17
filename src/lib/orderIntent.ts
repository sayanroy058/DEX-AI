import { ApiError } from "./apiClient";

// Stable client order IDs for exactly-once order submission.
//
// Each intent is stored in localStorage under PREFIX + canonical fingerprint:
//   inflight   -> request sent (or about to be); outcome not yet known
//   ambiguous  -> response lost or pending; the order may or may not exist
//   conflict   -> the engine rejected the ID/payload pairing; never retried
//   cancelled  -> a modify's cancel is proven (internal marker, not unresolved)
// A proven rejection or a proven success removes the entry.
//
// Safety rules:
// - Every send holds one cross-tab Web Lock for its whole duration. An
//   `inflight` entry seen while holding the lock therefore belongs to a tab
//   that died mid-send, and is treated as unresolved.
// - Any unresolved entry blocks every new ID in this browser. Only an explicit
//   retry of that exact entry may send again, and it reuses the stored ID.
// - Without Web Locks or working storage, nothing is sent (fail closed).

const PREFIX = "bitdx.oi:";
// Not a PREFIX match: "bitdx.oi-audit:" does not start with "bitdx.oi:".
const AUDIT_PREFIX = "bitdx.oi-audit:";
const LEGACY_KEY = "bitdx.pendingOrderIntent";
const LOCK_NAME = "bitdx-order-intents";

const STORAGE_MSG = "Browser storage is unavailable; the order was not sent.";
const LOCK_MSG = "Cross-tab order safety is unavailable in this browser; the order was not sent.";
const LEGACY_MSG =
  "Order intents saved by an older version could not be read; the order was not sent. Clear site data or contact support.";

export const CLIENT_ORDER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function newClientOrderId(): string {
  return crypto.randomUUID();
}

/** Stable error codes returned by the backend in the JSON body `{"code": ...}`. */
export const ERR_PENDING = "client_order_pending";
export const ERR_CONFLICT = "client_order_conflict";
export const ERR_REJECTED = "order_rejected";
export const ERR_NOT_OPEN = "order_not_open";

export type SubmitOutcome = "ambiguous" | "rejected" | "conflict";

/**
 * Classifies a failed submission. Only a proven rejection clears the intent.
 * An ID/payload conflict is kept as unresolved. Everything else is ambiguous.
 */
export function classifySubmitError(err: unknown): SubmitOutcome {
  if (!(err instanceof ApiError)) return "ambiguous";
  if (err.status === 0 || err.status >= 500) return "ambiguous";
  if (err.code === ERR_PENDING) return "ambiguous";
  if (err.code === ERR_CONFLICT) return "conflict";
  if (err.code === ERR_REJECTED) return "rejected";
  return "ambiguous";
}

export type IntentKind = "place" | "attached" | "modify" | "modify-cancel" | "legacy" | "unreadable";

export type UnresolvedIntent = {
  /** Storage key suffix (the canonical fingerprint). Used for dismissal. */
  key: string;
  /** Client order ID (for modify-cancel, the order being cancelled). */
  id: string;
  state: "inflight" | "ambiguous" | "conflict";
  kind: IntentKind;
  at: number;
  /** Original payload. Absent for legacy and unreadable entries. */
  fingerprint?: unknown;
};

/** True when the intent can be retried from its stored payload. */
export function isRetryable(i: UnresolvedIntent): boolean {
  return i.state !== "conflict" && (i.kind === "place" || i.kind === "attached" || i.kind === "modify" || i.kind === "modify-cancel");
}

/** Thrown before sending when an unresolved intent blocks this order. */
export class IntentUnresolvedError extends Error {
  readonly clientOrderId: string;
  readonly intent: UnresolvedIntent;
  constructor(intent: UnresolvedIntent) {
    super("An earlier order is unresolved in this browser. Reconcile it before placing another order.");
    this.name = "IntentUnresolvedError";
    this.clientOrderId = intent.id;
    this.intent = intent;
  }
}

/**
 * Thrown when another tab is already sending an order. The send is refused
 * rather than queued, so a double-submit cannot place a second identical order
 * after the first succeeds. The user retries once the other send has finished.
 */
export class IntentBusyError extends Error {
  constructor() {
    super("Another tab is submitting an order. Wait for it to finish, then check open orders.");
    this.name = "IntentBusyError";
  }
}

/** The original was cancelled, but a fill changed its remainder. */
export class CancelledWithoutReplacement extends Error {}

/** Thrown before sending when the intent cannot be durably recorded. Fail closed. */
export class IntentStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntentStorageError";
  }
}

type Entry = {
  id: string;
  state: "inflight" | "ambiguous" | "conflict" | "cancelled";
  kind: IntentKind;
  at: number;
  fingerprint?: unknown;
};

type LockManager = { request: (name: string, ...args: unknown[]) => Promise<unknown> };

const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) {
    try {
      l();
    } catch {
      // A failing subscriber must not affect storage writes.
    }
  }
}

function storage(): Storage {
  const ls = globalThis.localStorage;
  if (!ls) throw new IntentStorageError(STORAGE_MSG);
  return ls;
}

function lockManager(): LockManager {
  const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks;
  if (!locks?.request) throw new IntentStorageError(LOCK_MSG);
  return locks;
}

function parseEntry(raw: string): Entry {
  try {
    const v = JSON.parse(raw) as Partial<Entry> | null;
    if (v && typeof v.id === "string" && typeof v.state === "string" && typeof v.kind === "string" && typeof v.at === "number") {
      return v as Entry;
    }
  } catch {
    // Fall through: unreadable entries are treated as unresolved.
  }
  return { id: "", state: "ambiguous", kind: "unreadable", at: 0 };
}

function readEntry(key: string): Entry | undefined {
  let raw: string | null;
  try {
    raw = storage().getItem(PREFIX + key);
  } catch (e) {
    if (e instanceof IntentStorageError) throw e;
    throw new IntentStorageError(STORAGE_MSG);
  }
  return raw === null ? undefined : parseEntry(raw);
}

function intentKeys(): string[] {
  const ls = storage();
  const out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (k && k.startsWith(PREFIX)) out.push(k.slice(PREFIX.length));
  }
  return out;
}

function toUnresolved(key: string, e: Entry): UnresolvedIntent {
  return {
    key,
    id: e.id,
    state: e.state === "cancelled" ? "ambiguous" : e.state,
    kind: e.kind,
    at: e.at,
    fingerprint: e.fingerprint,
  };
}

function unresolved(): UnresolvedIntent[] {
  return intentKeys()
    .map((key) => ({ key, e: readEntry(key) as Entry }))
    .filter(({ e }) => e.state !== "cancelled")
    .map(({ key, e }) => toUnresolved(key, e))
    .sort((a, b) => a.at - b.at);
}

function writeEntry(key: string, e: Entry): void {
  try {
    storage().setItem(PREFIX + key, JSON.stringify(e));
  } catch (err) {
    if (err instanceof IntentStorageError) throw err;
    throw new IntentStorageError("Could not record the order intent; the order was not sent.");
  }
  notify();
}

function removeEntry(key: string): void {
  try {
    storage().removeItem(PREFIX + key);
  } catch {
    // Best effort. A leftover inflight entry blocks new orders until the user
    // retries (the engine replays the outcome) or dismisses it. It is never
    // sent again automatically.
  }
  notify();
}

/**
 * Records a failed send. Keeps the original error if the record cannot be written.
 * A proven rejection clears the intent only when this was the first send for it.
 * If an earlier send already left an unresolved record, that record describes
 * the original submission, which a later rejection does not prove. It is kept.
 */
function settleFailure(key: string, base: Omit<Entry, "state">, err: unknown, priorUnresolved: boolean): void {
  const outcome = classifySubmitError(err);
  try {
    if (outcome === "rejected" && !priorUnresolved) removeEntry(key);
    else writeEntry(key, { ...base, state: outcome === "conflict" ? "conflict" : "ambiguous" });
  } catch {
    // The inflight record stays and blocks, which is the safe default.
  }
}

/** One-time import of the pre-v2 single-map format. Fails closed on bad data. */
function migrateLegacy(): void {
  const ls = storage();
  const raw = ls.getItem(LEGACY_KEY);
  if (raw === null) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new IntentStorageError(LEGACY_MSG);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new IntentStorageError(LEGACY_MSG);
  for (const [fp, value] of Object.entries(parsed as Record<string, unknown>)) {
    const rec = value as { id?: unknown; at?: unknown } | null;
    if (!rec || typeof rec.id !== "string") throw new IntentStorageError(LEGACY_MSG);
    if (ls.getItem(PREFIX + fp) === null) {
      // Legacy entries have no stored payload, so they can only be dismissed.
      writeEntry(fp, {
        id: rec.id,
        state: "ambiguous",
        kind: "legacy",
        at: typeof rec.at === "number" ? rec.at : 0,
      });
    }
  }
  ls.removeItem(LEGACY_KEY);
}

/**
 * Runs `fn` under the cross-tab lock. `failFast` refuses instead of waiting when
 * another tab holds the lock (a send is in progress there).
 */
async function withLock<T>(fn: () => Promise<T> | T, failFast = false): Promise<T> {
  const locks = lockManager();
  const run = async (): Promise<T> => {
    migrateLegacy();
    return fn();
  };
  if (!failFast) return (await locks.request(LOCK_NAME, run)) as T;
  return (await locks.request(LOCK_NAME, { ifAvailable: true }, (lock: unknown) => {
    if (!lock) throw new IntentBusyError();
    return run();
  })) as T;
}

/**
 * Decides whether `key` may send and returns its existing entry (for ID reuse).
 * Throws when any other unresolved entry exists (global block), or when this
 * key is unresolved and the caller did not explicitly retry it.
 * `allow` lists keys the caller handles itself (the cancel/replace pair).
 */
function admit(key: string, opts: IntentOptions, allow: string[] = []): Entry | undefined {
  const others = unresolved().filter((u) => u.key !== key && !allow.includes(u.key));
  if (others.length > 0) throw new IntentUnresolvedError(others[0]);
  const own = readEntry(key);
  if (!own || own.state === "cancelled") return own;
  const u = toUnresolved(key, own);
  if (!opts.retry || !isRetryable(u)) throw new IntentUnresolvedError(u);
  return own;
}

// canonicalize serialises a payload with sorted keys so that logically equal
// payloads produce the same fingerprint regardless of property order.
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export type IntentOptions = {
  /** Explicit retry of the unresolved identical intent. Reuses its ID. */
  retry?: boolean;
  /** Re-read the selected record and active account under the cross-tab lock. */
  expectedId?: string;
  checkOwner?: () => Promise<void>;
};

/**
 * Runs `submit` with a stable client order ID for this fingerprint.
 *
 * - No unresolved entry: a new ID is generated and durably recorded before sending.
 * - Any unresolved entry, or this one without `retry`: throws IntentUnresolvedError.
 * - Unresolved entry retried explicitly: the same ID is reused.
 * - Storage or Web Locks unavailable: throws IntentStorageError, nothing sent.
 */
export async function submitWithIntent<T>(
  fingerprint: unknown,
  submit: (clientOrderId: string) => Promise<T>,
  opts: IntentOptions = {},
): Promise<T> {
  const key = canonicalize(fingerprint);
  const providedKind = (fingerprint as { kind?: unknown } | null)?.kind;
  const kind: IntentKind = providedKind === "modify" || providedKind === "attached" ? providedKind : "place";
  return withLock(async () => {
    if (opts.checkOwner) await opts.checkOwner();
    const own = admit(key, opts);
    // A retry queued before another tab resolved or dismissed the original
    // must never turn into a fresh placement with a new ID.
    if (opts.retry && (!own || own.state === "cancelled" || own.kind !== kind ||
      !CLIENT_ORDER_ID_RE.test(own.id) || canonicalize(own.fingerprint) !== key ||
      (opts.expectedId !== undefined && own.id !== opts.expectedId))) {
      throw new IntentStorageError("This order has changed or was already resolved. Check open orders before continuing.");
    }
    const id = own?.id || newClientOrderId();
    const base = { id, kind, at: Date.now(), fingerprint };
    writeEntry(key, { ...base, state: "inflight" });
    try {
      const result = await submit(id);
      removeEntry(key);
      return result;
    } catch (err) {
      settleFailure(key, base, err, own !== undefined && own.state !== "cancelled");
      throw err;
    }
  }, true);
}

/**
 * Explicit user dismissal of an unresolved intent. This only removes this
 * browser's blocking record. It does NOT cancel the order or prove its outcome.
 * Before the record is removed, an audit copy is written under AUDIT_PREFIX so
 * the client order ID and payload can still be reconciled later. If the audit
 * write fails, the entry is kept and dismissal throws (fail closed).
 */
export async function dismissIntent(key: string): Promise<void> {
  await withLock(() => {
    const e = readEntry(key);
    if (!e) return;
    const dismissedAt = Date.now();
    try {
      storage().setItem(
        `${AUDIT_PREFIX}${dismissedAt}:${key}`,
        JSON.stringify({ ...e, key, dismissedAt, note: "dismissed locally; order outcome NOT confirmed" }),
      );
    } catch {
      throw new IntentStorageError("Could not save the dismissal audit record; the unresolved order was kept.");
    }
    removeEntry(key);
  });
}

/** Audit records of dismissed intents in this browser, newest first. */
export function listDismissedIntents(): Array<Record<string, unknown>> {
  const ls = storage();
  const out: Array<Record<string, unknown>> = [];
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (!k || !k.startsWith(AUDIT_PREFIX)) continue;
    try {
      out.push(JSON.parse(ls.getItem(k) ?? "null") as Record<string, unknown>);
    } catch {
      // Unreadable audit records are skipped; they never block orders.
    }
  }
  return out.sort((a, b) => Number(b.dismissedAt) - Number(a.dismissedAt));
}

/** Unresolved intents in this browser, oldest first. Throws IntentStorageError if unreadable. */
export function listUnresolvedIntents(): UnresolvedIntent[] {
  migrateLegacy();
  return unresolved();
}

/** Subscribes to changes in this tab and in other tabs (via the storage event). */
export function subscribeIntents(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(PREFIX) || e.key === LEGACY_KEY) cb();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(cb);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

/**
 * Cancels an order and then places its replacement.
 *
 * - A proven cancel is recorded and never repeated, so a retry goes straight
 *   to the replacement.
 * - An ambiguous cancel stops the flow: no replacement is placed. A retry
 *   re-issues the cancel.
 * - `order_not_open` ends the flow with its error. The order is no longer
 *   resting (possibly filled), so no replacement is placed.
 * - Whether the replacement is blocked is checked before cancelling, so a
 *   cancel is never followed by a refused replacement.
 * - The cancel and the replacement each take the lock separately. Locks never nest.
 */
export async function cancelAndReplace<T>(
  orderId: string,
  replaceFingerprint: unknown,
  cancel: () => Promise<unknown>,
  replace: (clientOrderId: string) => Promise<T>,
  opts: IntentOptions = {},
): Promise<T> {
  const cancelKey = canonicalize({ kind: "modify-cancel", orderId });
  const replaceKey = canonicalize(replaceFingerprint);
  const resumingReplacement = await withLock(async () => {
    if (opts.checkOwner) await opts.checkOwner();
    const own = admit(cancelKey, opts, [replaceKey]);
    if ((opts.retry && !own) || (own && (own.id !== orderId || canonicalize(own.fingerprint) !== replaceKey))) {
      throw new IntentStorageError("The original edit is no longer available. Check open orders.");
    }
    if (own?.state === "cancelled") return true;
    if (opts.expectedId !== undefined && opts.expectedId !== own?.id) {
      throw new IntentStorageError("The cancellation has changed. Check open orders.");
    }
    admit(replaceKey, opts, [cancelKey]);
    const base = { id: orderId, kind: "modify-cancel" as const, at: Date.now(), fingerprint: replaceFingerprint };
    writeEntry(cancelKey, { ...base, state: "inflight" });
    try {
      await cancel();
    } catch (err) {
      if (err instanceof CancelledWithoutReplacement || (err instanceof ApiError && err.code === ERR_NOT_OPEN)) removeEntry(cancelKey);
      else settleFailure(cancelKey, base, err, own !== undefined);
      throw err;
    }
    writeEntry(cancelKey, { ...base, state: "cancelled" });
    return false;
  });
  // Retrying a lost cancel can legitimately create the first replacement;
  // retrying a lost replacement must find and reuse its existing ID.
  const result = await submitWithIntent(replaceFingerprint, replace,
    resumingReplacement ? opts : { checkOwner: opts.checkOwner });
  await withLock(() => removeEntry(cancelKey));
  return result;
}
