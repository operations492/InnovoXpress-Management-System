import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { InvoiceableJobDto } from '@/lib/api';

/** Ids per request; the server caps one call at 50. */
const BATCH = 25;
/** Ticks inside this window become one batch (and "Select all" a few). */
const DEBOUNCE_MS = 350;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface JobPricing {
  /** Every job priced so far in this dialog, ok or not, by consignment id. */
  prices: ReadonlyMap<string, InvoiceableJobDto>;
  /** Ticked jobs being priced right now. */
  pending: ReadonlySet<string>;
  /** Ticked jobs whose pricing request failed (network/server); `retry` tries again. */
  failed: ReadonlySet<string>;
  /** Jobs that turned out to be no longer invoiceable (billed meanwhile, …). */
  unavailable: ReadonlySet<string>;
  error: string | null;
  retry: () => void;
  /** Forget every price (call when the dialog opens: cards may have changed). */
  reset: () => void;
  /** Forget one job's price, so it is priced again if ticked (its waiting stop changed). */
  forget: (id: string) => void;
  /** Sum of the ticked jobs that are priced and ok. */
  total: number;
  /** Every ticked job has an ok price — safe to submit. */
  ready: boolean;
}

/**
 * Price only what is ticked.
 *
 * Listing jobs is free; pricing one costs a paid routing lookup. So the invoice
 * screens list everything instantly and this prices just the ticked jobs, in
 * debounced batches, keeping each answer for the life of the dialog. A ticked
 * job that comes back unpriceable or no longer invoiceable is unticked through
 * `setPicked`, and its reason stays in `prices` / `unavailable` for the row.
 */
export function useJobPricing(args: {
  clientId: string;
  /** Price for this existing invoice (its own tax rate) instead of a new one. */
  invoiceId?: string;
  picked: ReadonlySet<string>;
  setPicked: (update: (prev: Set<string>) => Set<string>) => void;
  /** False while the dialog is closed: nothing is priced. */
  enabled: boolean;
}): JobPricing {
  const { clientId, invoiceId, picked, setPicked, enabled } = args;

  const [prices, setPrices] = useState<Map<string, InvoiceableJobDto>>(() => new Map());
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  // Bumped on every reset, so an answer for a previous customer is ignored.
  const generation = useRef(0);

  const reset = useCallback(() => {
    generation.current += 1;
    setPrices(new Map());
    setPending(new Set());
    setFailed(new Set());
    setUnavailable(new Set());
    setError(null);
  }, []);

  // Another customer or invoice is another price book: start clean.
  useEffect(reset, [clientId, invoiceId, reset]);

  useEffect(() => {
    if (!enabled || !clientId) return;
    const need = [...picked].filter(
      (id) => !prices.has(id) && !pending.has(id) && !failed.has(id) && !unavailable.has(id),
    );
    if (need.length === 0) return;

    const gen = generation.current;
    const timer = setTimeout(async () => {
      if (gen !== generation.current) return;
      setPending((p) => new Set([...p, ...need]));
      for (let i = 0; i < need.length; i += BATCH) {
        const chunk = need.slice(i, i + BATCH);
        try {
          const res = await api.priceInvoiceJobs({
            clientId,
            consignmentIds: chunk,
            ...(invoiceId ? { invoiceId } : {}),
          });
          if (gen !== generation.current) return;
          setPrices((m) => {
            const next = new Map(m);
            for (const j of res.jobs) next.set(j.consignmentId, j);
            return next;
          });
          if (res.unavailable.length > 0) {
            setUnavailable((u) => new Set([...u, ...res.unavailable]));
          }
          const drop = [
            ...res.unavailable,
            ...res.jobs.filter((j) => !j.ok).map((j) => j.consignmentId),
          ];
          if (drop.length > 0) {
            setPicked((p) => {
              const next = new Set(p);
              for (const id of drop) next.delete(id);
              return next;
            });
          }
        } catch (e) {
          if (gen !== generation.current) return;
          setFailed((f) => new Set([...f, ...chunk]));
          setError(e instanceof Error ? e.message : 'Pricing failed');
        } finally {
          if (gen === generation.current) {
            setPending((p) => {
              const next = new Set(p);
              for (const id of chunk) next.delete(id);
              return next;
            });
          }
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [enabled, clientId, invoiceId, picked, prices, pending, failed, unavailable, setPicked]);

  const forget = useCallback((id: string) => {
    setPrices((m) => {
      if (!m.has(id)) return m;
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    setFailed((f) => {
      if (!f.has(id)) return f;
      const next = new Set(f);
      next.delete(id);
      return next;
    });
  }, []);

  const retry = useCallback(() => {
    setFailed(new Set());
    setError(null);
  }, []);

  const { total, ready } = useMemo(() => {
    let sum = 0;
    let allOk = true;
    for (const id of picked) {
      const p = prices.get(id);
      if (p?.ok) sum += p.grandTotal;
      else allOk = false;
    }
    return { total: round2(sum), ready: allOk };
  }, [picked, prices]);

  return { prices, pending, failed, unavailable, error, retry, reset, forget, total, ready };
}
