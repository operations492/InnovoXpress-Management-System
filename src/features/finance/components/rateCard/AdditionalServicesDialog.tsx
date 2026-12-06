/**
 * "Additional Services — <level>": the services one service level adds on one
 * rate card, each at this customer's price, and for the After Hour Charge the
 * times it runs at.
 *
 * Mount it only while it is open. The list lives in its own state and starts
 * from what is saved on every opening, so an abandoned edit never reappears.
 *
 * Only what is chosen is listed — never the whole catalogue. A service this
 * level has not added is charged at its standard price; the After Hour Charge
 * is charged only on levels that added it. Save replaces the level's whole
 * list in one request, and the server's answer goes straight into the card's
 * cache, so the read-only list under the level updates without a refetch.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Icon, Input, Modal } from '@/ui';
import { useToast } from '@/components/Toast';
import {
  api,
  type AdditionalServiceDto,
  type AfterHoursDto,
  type CardLevelServiceDto,
  type PutCardServicesPayload,
  type RateCardDetailDto,
  type ServiceTriggerDto,
} from '@/lib/api';
import { ADDITIONAL_SERVICES_KEY } from '@/store/AdditionalServicesProvider';
import { AfterHoursFields, describeHours, hasHours, hoursProblem } from '../ServiceHoursModal';
import { InlineCreate } from './InlineCreate';
import { AddRow } from './StepPanel';
import { errorText, money } from './rateValues';

/** One chosen service while it is being edited. */
interface Line {
  serviceId: string;
  name: string;
  trigger: ServiceTriggerDto;
  defaultRate: number | null;
  /** The standard after-hours times; only shown on the After Hour Charge. */
  standard: AfterHoursDto;
  price: string;
  ownTimes: boolean;
  /** This level's own times as typed. Kept while "standard" is chosen, so flipping back loses nothing. */
  hours: AfterHoursDto;
}

const isAfterHours = (trigger: ServiceTriggerDto) => trigger === 'AFTER_HOURS';

const fromSaved = (s: CardLevelServiceDto): Line => ({
  serviceId: s.additionalService.id,
  name: s.additionalService.name,
  trigger: s.additionalService.trigger,
  defaultRate: s.additionalService.defaultRate,
  standard: s.additionalService.hours,
  price: String(s.rate),
  ownTimes: s.hours !== null,
  hours: s.hours ?? s.additionalService.hours,
});

/** A newly chosen service starts at its standard price, or empty when it has none. */
const fromCatalogue = (s: AdditionalServiceDto): Line => ({
  serviceId: s.id,
  name: s.name,
  trigger: s.trigger,
  defaultRate: s.defaultRate,
  standard: s.hours,
  price: s.defaultRate === null ? '' : String(s.defaultRate),
  ownTimes: false,
  hours: s.hours,
});

/** Empty is "not typed yet" (Save waits); anything else must be a number ≥ 0. */
function priceProblem(l: Line): { empty: boolean; text: string } | null {
  const t = l.price.trim();
  if (t === '') return { empty: true, text: `Enter a price for ${l.name} to save.` };
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) {
    return { empty: false, text: `The price for ${l.name} must be a number, 0 or more.` };
  }
  return null;
}

function timesProblem(l: Line): string | null {
  if (!isAfterHours(l.trigger) || !l.ownTimes) return null;
  return (
    hoursProblem(l.hours) ??
    (hasHours(l.hours) ? null : 'Set at least one time range or All day, or use the standard times.')
  );
}

const hoursKey = (h: AfterHoursDto | null) =>
  h ? [h.weekdayFrom, h.weekdayTo, h.weekendFrom, h.weekendTo, h.weekendAllDay].join(',') : '-';

/** One comparable string per list, order-free, so "nothing changed" keeps Save disabled. */
const signature = (items: Array<{ id: string; rate: number; hours: AfterHoursDto | null }>) =>
  items
    .map((i) => `${i.id}|${i.rate}|${hoursKey(i.hours)}`)
    .sort()
    .join(';');

export function AdditionalServicesDialog({
  cardId,
  level,
  saved,
  onClose,
  onSaved,
}: {
  cardId: string;
  level: { id: string; name: string };
  /** What this level has added on the card, as saved. */
  saved: CardLevelServiceDto[];
  onClose: () => void;
  /** Called once the server has the new list, before closing. */
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const { flash } = useToast();
  const cardKey = ['rateCard', cardId];

  // Same key and query as the Additional Services screen.
  const catalogue = useQuery({
    queryKey: ADDITIONAL_SERVICES_KEY,
    queryFn: () => api.listAdditionalServices({ includeInactive: true }),
    staleTime: 60_000,
  });

  const [lines, setLines] = useState<Line[]>(() => saved.map(fromSaved));
  const [creating, setCreating] = useState(false);

  const chosen = new Set(lines.map((l) => l.serviceId));
  const addable = (catalogue.data ?? []).filter((s) => s.active && !chosen.has(s.id));

  const patchLine = (id: string, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.serviceId === id ? { ...l, ...patch } : l)));

  const add = (s: AdditionalServiceDto) => {
    // Re-adding one removed in this sitting brings back what was saved for it.
    const before = saved.find((x) => x.additionalService.id === s.id);
    setLines((prev) =>
      prev.some((l) => l.serviceId === s.id) ? prev : [...prev, before ? fromSaved(before) : fromCatalogue(s)],
    );
  };

  const problems = new Map(lines.map((l) => [l.serviceId, { price: priceProblem(l), times: timesProblem(l) }]));
  const invalid = [...problems.values()].some((p) => p.price !== null || p.times !== null);

  const payload: PutCardServicesPayload['services'] = lines.map((l) => ({
    additionalServiceId: l.serviceId,
    rate: Number(l.price.trim()),
    // Own times → the times; standard → null. Only the After Hour Charge carries times.
    ...(isAfterHours(l.trigger) ? { hours: l.ownTimes ? l.hours : null } : {}),
  }));
  const changed =
    signature(payload.map((p) => ({ id: p.additionalServiceId, rate: p.rate, hours: p.hours ?? null }))) !==
    signature(
      saved.map((s) => ({
        id: s.additionalService.id,
        rate: s.rate,
        hours: isAfterHours(s.additionalService.trigger) ? s.hours : null,
      })),
    );

  const create = useMutation({
    mutationFn: (v: { name: string; price: number | null }) =>
      api.createAdditionalService({ name: v.name, defaultRate: v.price }),
    onSuccess: (svc) => {
      qc.setQueryData<AdditionalServiceDto[]>(ADDITIONAL_SERVICES_KEY, (old) =>
        old ? [...old.filter((x) => x.id !== svc.id), svc] : old,
      );
      void qc.invalidateQueries({ queryKey: ADDITIONAL_SERVICES_KEY });
      add(svc);
      setCreating(false);
      flash(`${svc.name} created`);
    },
  });

  const save = useMutation({
    mutationFn: () => api.putCardServices(cardId, { serviceLevelId: level.id, services: payload }),
    // An in-flight read of the card would land stale over the answer below.
    onMutate: () => qc.cancelQueries({ queryKey: cardKey }),
    onSuccess: (list) => {
      // The response is the truth for this level: swap its rows, keep every other level's.
      qc.setQueryData<RateCardDetailDto>(cardKey, (old) =>
        old
          ? { ...old, services: [...old.services.filter((s) => s.serviceLevelId !== level.id), ...list] }
          : old,
      );
      // The Test price page caches what a level charges; let it re-read.
      void qc.invalidateQueries({ queryKey: ['cardServices', cardId] });
      onSaved();
      flash(`Additional Services saved for ${level.name}`);
      onClose();
    },
  });

  const busy = save.isPending || create.isPending;
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal
      open
      onClose={close}
      title={`Additional Services — ${level.name}`}
      width={640}
      footer={
        <>
          <Button variant="utility" size="sm" disabled={save.isPending} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!changed || invalid || busy}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[11px] text-muted-foreground">
        What this customer pays on <b className="text-foreground">{level.name}</b> jobs. A service not
        added here is charged at its standard price; the After Hour Charge is charged only on service
        levels that add it.
      </p>

      {lines.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No additional services yet.</p>
      ) : (
        <ul aria-label={`Additional services on ${level.name}`} className="flex flex-col">
          {lines.map((l) => {
            const p = problems.get(l.serviceId);
            return (
              <li key={l.serviceId} className="flex flex-col gap-2 border-b py-2.5 last:border-b-0">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="min-w-0 break-words text-sm text-foreground">{l.name}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {l.defaultRate === null
                        ? 'No standard price'
                        : `Standard price: ${money(l.defaultRate)}`}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="w-32">
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        prepend="$"
                        aria-label={`${l.name} price for ${level.name}`}
                        aria-invalid={p?.price != null && !p.price.empty}
                        placeholder="Price"
                        disabled={save.isPending}
                        value={l.price}
                        onChange={(e) => patchLine(l.serviceId, { price: e.target.value })}
                      />
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${l.name}`}
                      disabled={save.isPending}
                      onClick={() => setLines((prev) => prev.filter((x) => x.serviceId !== l.serviceId))}
                      className="grid size-8 place-items-center rounded text-muted-foreground hover:text-destructive disabled:opacity-50 max-sm:size-9"
                    >
                      <Icon name="x" size={13} />
                    </button>
                  </div>
                </div>

                {p?.price &&
                  (p.price.empty ? (
                    <p className="text-[11px] text-muted-foreground">{p.price.text}</p>
                  ) : (
                    <p role="alert" className="text-xs text-destructive">
                      {p.price.text}
                    </p>
                  ))}

                {isAfterHours(l.trigger) && (
                  <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-2.5">
                    <p className="text-[11px] text-muted-foreground">
                      Standard times:{' '}
                      <span className="text-foreground">
                        {hasHours(l.standard) ? describeHours(l.standard) : 'not set yet'}
                      </span>
                    </p>
                    <fieldset className="flex flex-col gap-1.5" disabled={save.isPending}>
                      <legend className="sr-only">Which after-hours times {level.name} uses</legend>
                      <label className="flex items-start gap-2 text-sm text-foreground">
                        <input
                          type="radio"
                          name={`times-${l.serviceId}`}
                          className="mt-1"
                          checked={!l.ownTimes}
                          onChange={() => patchLine(l.serviceId, { ownTimes: false })}
                        />
                        Use standard times
                      </label>
                      <label className="flex items-start gap-2 text-sm text-foreground">
                        <input
                          type="radio"
                          name={`times-${l.serviceId}`}
                          className="mt-1"
                          checked={l.ownTimes}
                          onChange={() => patchLine(l.serviceId, { ownTimes: true })}
                        />
                        Set times for this service level
                      </label>
                    </fieldset>
                    {l.ownTimes && (
                      <AfterHoursFields
                        value={l.hours}
                        disabled={save.isPending}
                        onChange={(h) => patchLine(l.serviceId, { hours: h })}
                      />
                    )}
                    {p?.times && (
                      <p role="alert" className="text-xs text-destructive">
                        {p.times}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-col gap-2 border-t pt-3">
        <span className="text-[11px] font-medium text-foreground">Add an additional service</span>
        {creating ? (
          <InlineCreate
            title="New additional service"
            nameLabel="New additional service name"
            priceLabel="Standard price"
            pending={create.isPending}
            error={create.isError ? errorText(create.error) : null}
            onSubmit={(v) => create.mutate(v)}
            onCancel={() => {
              create.reset();
              setCreating(false);
            }}
          />
        ) : catalogue.isPending ? (
          <p className="text-[11px] text-muted-foreground">Loading additional services…</p>
        ) : catalogue.isError ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-xs text-destructive">
              Couldn&rsquo;t load additional services: {errorText(catalogue.error)}
            </p>
            <Button variant="utility" size="sm" onClick={() => void catalogue.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <AddRow
            label="Add an additional service"
            options={addable}
            disabled={save.isPending}
            onPick={(id) => {
              const s = addable.find((x) => x.id === id);
              if (s) add(s);
            }}
            createLabel="+ Create a new additional service…"
            onCreate={() => {
              create.reset();
              setCreating(true);
            }}
          />
        )}
      </div>

      {save.isError && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          Couldn&rsquo;t save: {errorText(save.error)}. Your changes are still here.
        </p>
      )}
    </Modal>
  );
}
