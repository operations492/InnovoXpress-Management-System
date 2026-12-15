/*
 * Quotes — the editor's state: the operator's draft, the last calculation and
 * whether it still describes what is on screen.
 *
 * Inputs (the job) belong to the caller's form; this hook watches them. Input
 * changes recalculate on their own (debounced); draft edits never do — they
 * only make the price `stale` until the operator presses Recalculate, so a
 * half-typed number is never sent to the server.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type QuoteCalcDto } from '@/lib/api';
import {
  EMPTY_DRAFT,
  calcKey,
  missingQuoteInputs,
  pinsKey,
  saveBlockers,
  toCalculatePayload,
  type QuoteDraft,
  type QuoteInputs,
  type ValueField,
} from './quoteDraft';

export const DRAFT_CLEARED_NOTICE = 'Customer or service level changed — price edits were cleared.';
const DEBOUNCE_MS = 600;

export interface UseQuoteDraft {
  draft: QuoteDraft;
  calc: QuoteCalcDto | null;
  calculating: boolean;
  error: string | null;
  stale: boolean;
  missing: string[];
  blockers: string[];
  notice: string | null;
  /** null = back to the card value (removes the override). */
  setValue(f: ValueField, v: number | null): void;
  setServicePrice(id: string, v: number | null): void;
  setReason(key: string, text: string): void;
  setAfterHours(v: boolean | null): void;
  setTypedKm(v: number | null): void;
  /** % off this quote's total, after tax; null = no discount (0). Clamped to 0–100. */
  setDiscountPct(v: number | null): void;
  recalculate(): Promise<QuoteCalcDto | null>;
  /** `baseline` = the inputs the caller's form/picker reset will produce. */
  reset(draft?: QuoteDraft | null, baseline?: QuoteInputs): void;
}

interface Previous {
  clientId: string | null;
  serviceLevelId: string;
  pins: string;
}
const previousOf = (i: QuoteInputs): Previous => ({
  clientId: i.clientId,
  serviceLevelId: i.serviceLevelId,
  pins: pinsKey(i),
});

const hasPriceEdits = (d: QuoteDraft): boolean =>
  Object.keys(d.overrides).length > 0 ||
  Object.keys(d.serviceOverrides).length > 0 ||
  Object.keys(d.reasons).length > 0 ||
  (d.discountPct ?? 0) > 0;

/**
 * A seeded draft (from a stored quote) can carry a price for the After Hour
 * service, which is never in `additionalServiceIds` unless the order ticks it.
 * Until the first calculation names that service, this is how it is known.
 */
const seededAfterHoursId = (d: QuoteDraft, i: QuoteInputs): string | null =>
  Object.keys(d.serviceOverrides).find((id) => !i.additionalServiceIds.includes(id)) ?? null;

export function useQuoteDraft(opts: {
  inputs: QuoteInputs;
  enabled: boolean;
  initialDraft?: QuoteDraft | null;
  resetKey?: unknown;
}): UseQuoteDraft {
  const { inputs, enabled, initialDraft = null, resetKey } = opts;

  const [draft, setDraft] = useState<QuoteDraft>(() => initialDraft ?? EMPTY_DRAFT);
  const [calc, setCalc] = useState<QuoteCalcDto | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastCalcKey, setLastCalcKey] = useState<string | null>(null);
  const [afterHoursId, setAfterHoursId] = useState<string | null>(() =>
    initialDraft ? seededAfterHoursId(initialDraft, inputs) : null,
  );
  const [resetTick, setResetTick] = useState(0);

  // Read by the async/timer paths, which must see the latest values rather
  // than the ones captured when they were scheduled.
  const inputsRef = useRef(inputs);
  const draftRef = useRef(draft);
  const afterHoursIdRef = useRef(afterHoursId);
  const initialDraftRef = useRef(initialDraft);
  /** Only the newest request may land; older responses are dropped. */
  const requestRef = useRef(0);
  /** The client / level / pins the current draft was made for. */
  const previousRef = useRef<Previous | null>(null);

  useEffect(() => {
    inputsRef.current = inputs;
    initialDraftRef.current = initialDraft;
  });

  useEffect(
    () => () => {
      requestRef.current += 1; // unmounted: nothing in flight may land
    },
    [],
  );

  /** Every draft change goes through here so the ref is never behind the state. */
  const update = useCallback((fn: (d: QuoteDraft) => QuoteDraft) => {
    const next = fn(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  }, []);

  const recalculate = useCallback(async (): Promise<QuoteCalcDto | null> => {
    const i = inputsRef.current;
    if (missingQuoteInputs(i).length) return null;
    const seq = ++requestRef.current;
    const ahId = afterHoursIdRef.current;
    const payload = toCalculatePayload(i, draftRef.current, ahId);
    setCalculating(true);
    try {
      const res = await api.calculateQuote(payload);
      if (seq !== requestRef.current) return null;
      const nextAh = res.afterHours.serviceId ?? ahId;
      afterHoursIdRef.current = nextAh;
      setAfterHoursId(nextAh);
      setCalc(res);
      // The key of what was actually sent: if the After Hour id only became
      // known now and the draft prices it, the next render reads as stale.
      setLastCalcKey(JSON.stringify(payload));
      setError(null);
      return res;
    } catch (e) {
      if (seq !== requestRef.current) return null;
      // The last good calculation stays on screen; `stale` stays true.
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      if (seq === requestRef.current) setCalculating(false);
    }
  }, []);

  const reset = useCallback((next?: QuoteDraft | null, baseline?: QuoteInputs) => {
    requestRef.current += 1;
    const d = next ?? EMPTY_DRAFT;
    draftRef.current = d;
    setDraft(d);
    setCalc(null);
    setError(null);
    setNotice(null);
    setLastCalcKey(null);
    setCalculating(false);
    const seeded = seededAfterHoursId(d, baseline ?? inputsRef.current);
    if (seeded) {
      afterHoursIdRef.current = seeded;
      setAfterHoursId(seeded);
    }
    // Synchronous, so the form filling in after this never reads as a change.
    if (baseline) previousRef.current = previousOf(baseline);
    setResetTick((t) => t + 1);
  }, []);

  const inputsJson = JSON.stringify(inputs);

  // Inputs moved away from the ones the draft was made for.
  useEffect(() => {
    const now = previousOf(JSON.parse(inputsJson) as QuoteInputs);
    const before = previousRef.current;
    previousRef.current = now;
    if (!before) return;
    const party = before.clientId !== now.clientId || before.serviceLevelId !== now.serviceLevelId;
    const pins = before.pins !== now.pins;
    const d = draftRef.current;
    const clearEdits = party && hasPriceEdits(d);
    const clearKm = pins && d.typedKm !== null;
    if (!clearEdits && !clearKm) return;
    update((cur) => ({
      ...cur,
      ...(clearEdits ? { overrides: {}, serviceOverrides: {}, reasons: {}, discountPct: 0 } : {}),
      ...(clearKm ? { typedKm: null } : {}),
    }));
    if (clearEdits) setNotice(DRAFT_CLEARED_NOTICE);
  }, [inputsJson, update]);

  // resetKey moved: back to the caller's initial draft.
  const resetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (Object.is(resetKeyRef.current, resetKey)) return;
    resetKeyRef.current = resetKey;
    reset(initialDraftRef.current, inputsRef.current);
  }, [resetKey, reset]);

  const missing = missingQuoteInputs(inputs);
  const ready = enabled && missing.length === 0;

  // Auto-calculate on an input change, on enable, and after reset().
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => {
      void recalculate();
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [ready, inputsJson, resetTick, recalculate]);

  const key = missing.length ? null : calcKey(inputs, draft, afterHoursId);
  const stale = key === null || key !== lastCalcKey;

  const setValue = useCallback(
    (f: ValueField, v: number | null) =>
      update((d) => {
        const overrides = { ...d.overrides };
        if (v === null) delete overrides[f];
        else overrides[f] = v;
        return { ...d, overrides };
      }),
    [update],
  );

  const setServicePrice = useCallback(
    (id: string, v: number | null) =>
      update((d) => {
        const serviceOverrides = { ...d.serviceOverrides };
        if (v === null) delete serviceOverrides[id];
        else serviceOverrides[id] = v;
        return { ...d, serviceOverrides };
      }),
    [update],
  );

  const setReason = useCallback(
    (k: string, text: string) => update((d) => ({ ...d, reasons: { ...d.reasons, [k]: text } })),
    [update],
  );

  const setAfterHours = useCallback((v: boolean | null) => update((d) => ({ ...d, afterHours: v })), [update]);
  const setTypedKm = useCallback((v: number | null) => update((d) => ({ ...d, typedKm: v })), [update]);
  // Like every other draft edit: it moves calcKey, so the price reads stale until recalculated.
  const setDiscountPct = useCallback(
    (v: number | null) =>
      update((d) => ({
        ...d,
        discountPct: v === null || !Number.isFinite(v) ? 0 : Math.min(Math.max(v, 0), 100),
      })),
    [update],
  );

  return {
    draft,
    calc,
    calculating,
    error,
    stale,
    missing,
    blockers: saveBlockers(calc, draft, stale, missing),
    notice,
    setValue,
    setServicePrice,
    setReason,
    setAfterHours,
    setTypedKm,
    setDiscountPct,
    recalculate,
    reset,
  };
}
