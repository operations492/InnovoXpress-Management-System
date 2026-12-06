/**
 * Finance → Rate Cards → one card. Four steps, left to right: service level,
 * freight item, delivery zone, then the five numbers.
 *
 * A price belongs to one (service level, delivery zone). Freight items are
 * listed for reference only: every freight item uses the same zone prices.
 * Additional Services are added per service level (its Additional Services
 * button), each at this customer's price; the After Hour Charge carries its
 * times there too. A service level is on the card while it has a zone price or
 * an additional service.
 *
 * Stability rules this page is built around — each one closes a way the old
 * editor lost or invented numbers:
 *  - The form is DERIVED: it shows the saved rate unless the operator has
 *    unsaved edits for that exact cell. Nothing is copied into state on a key
 *    change, so late-arriving data can never leave it blank, and a refetch
 *    re-syncs it whenever there is nothing unsaved.
 *  - Unsaved edits are never thrown away silently: moving to another cell,
 *    removing their level or leaving the page asks first.
 *  - Dialogs mount only while open, so each opening starts from what is saved.
 *  - After a write, the cache takes the server's answer and the refetch lands
 *    BEFORE local edits are dropped, so old values never flash back.
 *  - The whole body is keyed by card id, so no state crosses between cards.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Icon } from '@/ui';
import { useToast } from '@/components/Toast';
import {
  api,
  type CardLevelServiceDto,
  type RateCardDetailDto,
  type RouteRateDto,
  type ServiceLevelDto,
} from '@/lib/api';
import { REFERENCE_KEY } from '@/store/TasksProvider';
import { AdditionalServicesDialog } from './components/rateCard/AdditionalServicesDialog';
import { ConfirmModal } from './components/rateCard/ConfirmModal';
import { InlineCreate } from './components/rateCard/InlineCreate';
import { LevelServicesSummary } from './components/rateCard/LevelServicesSummary';
import { RateForm } from './components/rateCard/RateForm';
import { AddRow, Note, Row, Step, TextLink } from './components/rateCard/StepPanel';
import {
  errorText,
  money,
  rateProblem,
  sameValues,
  toNumbers,
  upsertRate,
  valuesOf,
  type RateFieldKey,
  type RateValues,
} from './components/rateCard/rateValues';

export function RateCardEditorPage() {
  const { cardId = '' } = useParams();
  // Keyed: every piece of local state (drafts, added levels, open dialogs)
  // starts afresh when the operator moves to another card.
  return <RateCardEditor key={cardId} cardId={cardId} />;
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center font-mono text-[11px] text-muted-foreground hover:text-foreground max-sm:min-h-9"
    >
      ← Rate cards
    </button>
  );
}

/** Loads the card; the editor itself only ever mounts with real data. */
function RateCardEditor({ cardId }: { cardId: string }) {
  const navigate = useNavigate();
  const card = useQuery({ queryKey: ['rateCard', cardId], queryFn: () => api.getRateCard(cardId) });

  if (card.data) return <EditorBody cardId={cardId} card={card.data} />;

  return (
    <div className="flex flex-col gap-3 p-3 sm:p-4">
      <BackLink onClick={() => navigate('/finance/rate-cards')} />
      {card.isError ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-6">
          <p role="alert" className="text-sm font-medium text-foreground">
            Couldn&rsquo;t open this rate card.
          </p>
          <p className="text-xs text-muted-foreground">{errorText(card.error)}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="utility" size="sm" onClick={() => void card.refetch()}>
              Try again
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/finance/rate-cards')}>
              Back to Rate Cards
            </Button>
          </div>
        </div>
      ) : (
        <p className="py-16 text-center text-sm text-muted-foreground">Loading rate card…</p>
      )}
    </div>
  );
}

type Selection = Partial<Record<'sl' | 'fi' | 'to', string | null>>;

/** Unsaved edits, tagged with the one cell they belong to. */
interface Draft {
  sl: string;
  to: string;
  values: RateValues;
}

interface LevelOnCard {
  id: string;
  name: string;
  /** Zone prices saved for it. */
  count: number;
  /** Additional services saved for it. With no prices either, it is on the card only for this session. */
  services: CardLevelServiceDto[];
}

/** Inactive levels too: a retired level this card still prices must keep its name. */
const LEVELS_KEY = ['serviceLevels', { includeInactive: true }];

function EditorBody({ cardId, card }: { cardId: string; card: RateCardDetailDto }) {
  const navigate = useNavigate();
  const { flash } = useToast();
  const qc = useQueryClient();
  const cardKey = ['rateCard', cardId];

  /*
   * The choices live in the URL, not in component state: the selection
   * survives a refresh, can be pasted to a colleague, and Back steps through it.
   */
  const [params, setParams] = useSearchParams();
  const sl = params.get('sl');
  const fi = params.get('fi');
  const to = params.get('to');

  const setSelection = (patch: Selection, replace = false) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace },
    );

  const zoneListId = card.zoneList.id;
  const zoneList = useQuery({
    queryKey: ['zoneList', zoneListId],
    queryFn: () => api.getZoneList(zoneListId),
  });
  const levelCatalogue = useQuery({
    queryKey: LEVELS_KEY,
    queryFn: () => api.listServiceLevels({ includeInactive: true }),
  });
  const freightItems = useQuery({
    queryKey: ['freightItems'],
    queryFn: () => api.listFreightItems(),
  });

  const rates = card.rates;
  const zones = (zoneList.data?.zones ?? []).filter((z) => z.active);
  const activeItems = (freightItems.data ?? []).filter((f) => f.active);

  const rateFor = (level: string | null, zone: string | null): RouteRateDto | null =>
    level && zone
      ? (rates.find((r) => r.serviceLevel.id === level && r.toZone.id === zone) ?? null)
      : null;

  // ---------------------------------------------------------------- levels

  /*
   * Levels added in this sitting, or that lost their last price in it. They
   * have nothing saved, so without this they would vanish the moment
   * something else was selected.
   */
  const [sessionLevels, setSessionLevels] = useState<string[]>([]);
  const keepLevel = (id: string) =>
    setSessionLevels((prev) => (prev.includes(id) ? prev : [...prev, id]));

  const names = new Map<string, string>();
  for (const l of levelCatalogue.data ?? []) names.set(l.id, l.name);
  for (const r of rates) if (!names.has(r.serviceLevel.id)) names.set(r.serviceLevel.id, r.serviceLevel.name);

  const priced = new Map<string, number>();
  for (const r of rates) priced.set(r.serviceLevel.id, (priced.get(r.serviceLevel.id) ?? 0) + 1);

  const servicesByLevel = new Map<string, CardLevelServiceDto[]>();
  for (const s of card.services) {
    const list = servicesByLevel.get(s.serviceLevelId) ?? [];
    list.push(s);
    servicesByLevel.set(s.serviceLevelId, list);
  }

  const onCard = new Set<string>([
    ...priced.keys(),
    ...servicesByLevel.keys(),
    ...sessionLevels,
    ...(sl ? [sl] : []),
  ]);
  const catalogueOrder = (levelCatalogue.data ?? []).map((l) => l.id);
  const levels: LevelOnCard[] = [
    ...catalogueOrder.filter((id) => onCard.has(id)),
    ...[...onCard].filter((id) => !catalogueOrder.includes(id)),
  ]
    .filter((id) => names.has(id))
    .map((id) => ({
      id,
      name: names.get(id) as string,
      count: priced.get(id) ?? 0,
      services: servicesByLevel.get(id) ?? [],
    }));
  const addableLevels = (levelCatalogue.data ?? []).filter((l) => l.active && !onCard.has(l.id));

  const levelName = (id: string | null) => (id && names.get(id)) || 'This service level';
  const zoneName = (id: string | null) => zones.find((z) => z.id === id)?.name ?? 'this zone';

  // ----------------------------------------------------------------- zones

  /*
   * Step 3 lists only the zones a level prices, plus the ones added to it in
   * this sitting (and the selected one). The same keep-alive as levels: a zone
   * added but not yet priced must not vanish when another is clicked.
   */
  const [sessionZones, setSessionZones] = useState<Record<string, string[]>>({});
  const keepZone = (level: string, zone: string) =>
    setSessionZones((prev) => {
      const list = prev[level] ?? [];
      return list.includes(zone) ? prev : { ...prev, [level]: [...list, zone] };
    });
  const zoneShown = (level: string, zone: string) =>
    rateFor(level, zone) !== null || (sessionZones[level] ?? []).includes(zone);

  const levelZones = sl ? zones.filter((z) => z.id === to || zoneShown(sl, z.id)) : [];
  const addableZones = sl ? zones.filter((z) => !levelZones.some((x) => x.id === z.id)) : [];

  // ----------------------------------------------------------------- draft

  const [draft, setDraft] = useState<Draft | null>(null);
  const draftDirty =
    draft !== null && !sameValues(draft.values, valuesOf(rateFor(draft.sl, draft.to)));
  const draftHere = draft !== null && draftDirty && draft.sl === sl && draft.to === to;
  /** Unsaved edits for a cell other than the one in the URL (e.g. after browser Back). */
  const draftElsewhere = draft !== null && draftDirty && !draftHere;

  const saved = rateFor(sl, to);
  const shown: RateValues = draftHere && draft ? draft.values : valuesOf(saved);

  // A draft the saved data has caught up with is not an edit any more.
  useEffect(() => {
    if (draft && !draftDirty) setDraft(null);
  }, [draft, draftDirty]);

  // Closing the tab or reloading with unsaved numbers asks the browser to confirm.
  useEffect(() => {
    if (!draftDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [draftDirty]);

  /*
   * First visit with a bare URL: open on the first saved price so the steps
   * show real numbers. A card with no prices opens on nothing rather than on
   * an arbitrary level, so nothing appears that the operator did not choose.
   */
  useEffect(() => {
    if (params.get('sl')) return;
    const first = card.rates[0];
    if (first) setSelection({ sl: first.serviceLevel.id, to: first.toZone.id }, true);
    // Once per card: the body is keyed by card id and mounts with data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ----------------------------------------------------------------- guard

  /** An action waiting on "Discard unsaved changes?". */
  const [pendingAction, setPendingAction] = useState<{ run: () => void } | null>(null);

  const guard = (run: () => void, touchesDraft: boolean) => {
    if (draftDirty && touchesDraft) setPendingAction({ run });
    else run();
  };

  /** Move to another cell. Changing the freight item never goes through here: it is not part of a price. */
  const pickCell = (patch: { sl?: string; to?: string }) => {
    const nextSl = patch.sl ?? sl;
    let nextTo = patch.to ?? to;
    // A zone carried over from another level that this one neither prices nor
    // added is dropped, so Step 3 shows only what was chosen for this level.
    if (patch.sl && patch.to === undefined && nextTo && !zoneShown(patch.sl, nextTo)) nextTo = null;
    const leaving = draft !== null && (draft.sl !== nextSl || draft.to !== nextTo);
    guard(() => {
      if (leaving) setDraft(null);
      if (patch.sl) keepLevel(patch.sl);
      if (patch.to && nextSl) keepZone(nextSl, patch.to);
      setSelection(patch.sl ? { sl: patch.sl, to: nextTo } : { to: nextTo });
    }, leaving);
  };

  const leave = (path: string) =>
    guard(() => {
      setDraft(null);
      navigate(path);
    }, true);

  // ------------------------------------------------------------- mutations

  const patchCard = (fn: (c: RateCardDetailDto) => RateCardDetailDto) =>
    qc.setQueryData<RateCardDetailDto>(cardKey, (old) => (old ? fn(old) : old));
  const patchRates = (fn: (rates: RouteRateDto[]) => RouteRateDto[]) =>
    patchCard((c) => ({ ...c, rates: fn(c.rates) }));

  /*
   * Every write: cancel any in-flight read (it would land stale), put the
   * server's answer in the cache, wait for the refetch, and only then drop the
   * local edits — so the form never flashes the old numbers.
   */
  const saveRate = useMutation({
    mutationFn: (v: Draft) =>
      api.putRouteRate(cardId, { serviceLevelId: v.sl, toZoneId: v.to, ...toNumbers(v.values) }),
    onMutate: () => qc.cancelQueries({ queryKey: cardKey }),
    onSuccess: async (rate, v) => {
      patchRates((rs) => upsertRate(rs, rate));
      await qc.invalidateQueries({ queryKey: cardKey });
      setDraft((d) => (d && d.sl === v.sl && d.to === v.to ? null : d));
      flash('Price saved');
    },
  });

  const [removingRate, setRemovingRate] = useState<RouteRateDto | null>(null);
  const removeRate = useMutation({
    mutationFn: (r: RouteRateDto) => api.deleteRouteRate(cardId, r.id),
    onMutate: () => qc.cancelQueries({ queryKey: cardKey }),
    onSuccess: async (_v, r) => {
      patchRates((rs) => rs.filter((x) => x.id !== r.id));
      // Its level and its zone stay listed even if that was their last price.
      keepLevel(r.serviceLevel.id);
      keepZone(r.serviceLevel.id, r.toZone.id);
      await qc.invalidateQueries({ queryKey: cardKey });
      // Only the removed cell's edits go; whatever is selected now is untouched.
      setDraft((d) => (d && d.sl === r.serviceLevel.id && d.to === r.toZone.id ? null : d));
      setRemovingRate(null);
      flash('Price removed');
    },
  });

  /** Take a level off the card locally: its session entries, its edits, its selection. */
  const forgetLevel = (id: string) => {
    setSessionLevels((prev) => prev.filter((x) => x !== id));
    setSessionZones((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setDraft((d) => (d && d.sl === id ? null : d));
    setParams(
      (prev) => {
        if (prev.get('sl') !== id) return prev;
        const next = new URLSearchParams(prev);
        next.delete('sl');
        return next;
      },
      { replace: true },
    );
  };

  const [removingLevel, setRemovingLevel] = useState<LevelOnCard | null>(null);
  const removeLevel = useMutation({
    mutationFn: (id: string) => api.removeCardServiceLevel(cardId, id),
    onMutate: () => qc.cancelQueries({ queryKey: cardKey }),
    onSuccess: async (_v, id) => {
      // The server deleted both its zone prices and its additional services.
      patchCard((c) => ({
        ...c,
        rates: c.rates.filter((r) => r.serviceLevel.id !== id),
        services: c.services.filter((s) => s.serviceLevelId !== id),
      }));
      qc.removeQueries({ queryKey: ['cardServices', cardId, id] });
      await qc.invalidateQueries({ queryKey: cardKey });
      forgetLevel(id);
      setRemovingLevel(null);
      flash('Service level removed from this card');
    },
  });

  const askRemoveLevel = (level: LevelOnCard) => {
    if (level.count === 0 && level.services.length === 0) {
      // Never saved: nothing on the server to delete, only local edits to protect.
      guard(() => forgetLevel(level.id), draft?.sl === level.id);
      return;
    }
    removeLevel.reset();
    setRemovingLevel(level);
  };

  /** "+ Create a new service level…": the inline form under the dropdown. */
  const [creatingLevel, setCreatingLevel] = useState(false);
  const createLevel = useMutation({
    mutationFn: (name: string) => api.createServiceLevel({ name }),
    onSuccess: (level) => {
      // Into the catalogue cache first, so its row has a name before the refetch lands.
      qc.setQueryData<ServiceLevelDto[]>(LEVELS_KEY, (old) =>
        old ? [...old.filter((l) => l.id !== level.id), level] : old,
      );
      void qc.invalidateQueries({ queryKey: ['serviceLevels'] });
      void qc.invalidateQueries({ queryKey: REFERENCE_KEY });
      setCreatingLevel(false);
      // On the card for this session even if a draft elsewhere keeps it from being selected.
      keepLevel(level.id);
      pickCell({ sl: level.id });
      flash(`${level.name} created and added to this card`);
    },
  });

  const edit = (key: RateFieldKey, value: string) => {
    if (!sl || !to) return;
    if (saveRate.isError) saveRate.reset();
    const values = { ...shown, [key]: value };
    // Typing back to the saved value is not an edit.
    setDraft(sameValues(values, valuesOf(saved)) ? null : { sl, to, values });
  };

  const [servicesFor, setServicesFor] = useState<{ id: string; name: string } | null>(null);

  // ----------------------------------------------------------------- step 4

  const sameCell = (v: Draft | undefined) => !!v && v.sl === sl && v.to === to;
  const savingHere = saveRate.isPending && sameCell(saveRate.variables);
  const saveErrorHere =
    saveRate.isError && sameCell(saveRate.variables) ? errorText(saveRate.error) : null;

  let step4: ReactNode;
  if (draftElsewhere && draft) {
    step4 = (
      <Note>
        <Badge tone="warning">Unsaved changes</Badge>
        <span>
          Your price for{' '}
          <b className="text-foreground">
            {levelName(draft.sl)} → {zoneName(draft.to)}
          </b>{' '}
          hasn&rsquo;t been saved.
        </span>
        <span className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" size="sm" onClick={() => setSelection({ sl: draft.sl, to: draft.to })}>
            Go back to it
          </Button>
          <Button variant="utility" size="sm" onClick={() => setDraft(null)}>
            Discard it
          </Button>
        </span>
      </Note>
    );
  } else if (!sl) {
    step4 = <Note>Pick a service level first.</Note>;
  } else if (!to) {
    step4 = <Note>Choose or add a delivery zone to price it.</Note>;
  } else if (zoneList.isPending) {
    step4 = <Note>Loading…</Note>;
  } else if (!zones.some((z) => z.id === to)) {
    step4 = <Note>That zone is no longer in this card&rsquo;s zone list. Choose another.</Note>;
  } else {
    step4 = (
      <RateForm
        levelName={levelName(sl)}
        zoneName={zoneName(to)}
        saved={saved}
        values={shown}
        dirty={draftHere}
        problem={rateProblem(shown)}
        saving={savingHere}
        error={saveErrorHere}
        onChange={edit}
        onSave={() => saveRate.mutate({ sl, to, values: shown })}
        onDiscard={() => setDraft(null)}
        onRemove={() => {
          if (!saved) return;
          removeRate.reset();
          setRemovingRate(saved);
        }}
      />
    );
  }

  // ----------------------------------------------------------------- render

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="px-3 pt-3 sm:px-4 sm:pt-4">
        <BackLink onClick={() => leave('/finance/rate-cards')} />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-2 pb-3 sm:px-4">
        <h1 className="min-w-0 break-words font-display text-[22px] font-bold tracking-tight text-foreground">
          {card.name}
        </h1>
        <span className="min-w-0 font-mono text-[11px] text-muted-foreground">
          {`${card.client.name} · ${card.zoneList.name} · ${card.validFrom.slice(0, 10)} → ${card.validTo.slice(0, 10)}`}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
          <Button variant="ghost" size="sm" onClick={() => leave(`/finance/rate-cards/${cardId}/test`)}>
            Test price
          </Button>
        </div>
      </div>

      {/* auto-rows-max below xl: stacked steps take their full content height and
          this box scrolls. Plain auto rows in a fixed-height grid squeezed each step
          to its 160px minimum and its overflow-hidden card cut the fields off. From
          xl the four columns share one full-height row as before. */}
      <div className="grid min-h-0 flex-1 auto-rows-max gap-4 overflow-auto p-3 sm:p-4 md:grid-cols-2 xl:auto-rows-auto xl:grid-cols-4">
        {/* Step 1 */}
        <Step
          n={1}
          title="Service level"
          footer={
            <>
              <p className="text-[11px] text-muted-foreground">
                Pick an existing service level or create a new one.
              </p>
              {creatingLevel ? (
                <InlineCreate
                  title="New service level"
                  nameLabel="New service level name"
                  pending={createLevel.isPending}
                  error={createLevel.isError ? errorText(createLevel.error) : null}
                  onSubmit={({ name }) => createLevel.mutate(name)}
                  onCancel={() => {
                    createLevel.reset();
                    setCreatingLevel(false);
                  }}
                />
              ) : (
                <AddRow
                  label="Add a service level"
                  options={addableLevels}
                  disabled={levelCatalogue.isPending}
                  onPick={(id) => pickCell({ sl: id })}
                  createLabel="+ Create a new service level…"
                  onCreate={() => {
                    createLevel.reset();
                    setCreatingLevel(true);
                  }}
                />
              )}
              <TextLink onClick={() => leave('/finance/service-levels')}>
                Manage service levels →
              </TextLink>
            </>
          }
        >
          {levelCatalogue.isPending ? (
            <Note>Loading service levels…</Note>
          ) : levels.length === 0 ? (
            <Note>No service levels on this card yet. Add one below to start pricing.</Note>
          ) : (
            levels.map((l) => {
              const unsaved = l.count === 0 && l.services.length === 0;
              return (
                <Row
                  key={l.id}
                  label={l.name}
                  selected={l.id === sl}
                  meta={`${l.count} zone${l.count === 1 ? '' : 's'} priced`}
                  badges={unsaved ? <Badge tone="warning">Not saved</Badge> : undefined}
                  onClick={() => pickCell({ sl: l.id })}
                  actions={
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setServicesFor({ id: l.id, name: l.name })}
                      >
                        Additional Services
                      </Button>
                      <button
                        type="button"
                        aria-label={`Remove ${l.name} from this card`}
                        onClick={() => askRemoveLevel(l)}
                        className="grid size-8 place-items-center rounded text-muted-foreground hover:text-destructive max-sm:size-9"
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </>
                  }
                  details={<LevelServicesSummary levelName={l.name} services={l.services} />}
                />
              );
            })
          )}
        </Step>

        {/* Step 2 — reference only */}
        <Step
          n={2}
          title="Freight item"
          footer={
            <TextLink onClick={() => leave('/finance/freight-items')}>
              Edit or add freight items →
            </TextLink>
          }
        >
          <p className="border-b px-3 py-2 text-[11px] text-muted-foreground">
            Freight items don&rsquo;t change the price — every freight item uses the same zone prices.
          </p>
          {freightItems.isPending ? (
            <Note>Loading freight items…</Note>
          ) : freightItems.isError ? (
            <Note>
              <span role="alert">Couldn&rsquo;t load freight items.</span>
              <Button variant="utility" size="sm" onClick={() => void freightItems.refetch()}>
                Try again
              </Button>
            </Note>
          ) : activeItems.length === 0 ? (
            <Note>No freight items in the catalogue yet.</Note>
          ) : (
            activeItems.map((f) => (
              <Row
                key={f.id}
                label={f.name}
                selected={f.id === fi}
                onClick={() => setSelection({ fi: f.id })}
              />
            ))
          )}
        </Step>

        {/* Step 3 */}
        <Step
          n={3}
          title="Delivery zone"
          footer={
            <>
              {sl && zoneList.isSuccess && (
                <AddRow label="Add a zone" options={addableZones} onPick={(id) => pickCell({ to: id })} />
              )}
              <TextLink onClick={() => leave(`/finance/service-zones/${zoneListId}`)}>
                Edit zones in {card.zoneList.name} →
              </TextLink>
            </>
          }
        >
          {!sl ? (
            <Note>Pick a service level first.</Note>
          ) : zoneList.isPending ? (
            <Note>Loading zones…</Note>
          ) : zoneList.isError ? (
            <Note>
              <span role="alert">Couldn&rsquo;t load the zones.</span>
              <Button variant="utility" size="sm" onClick={() => void zoneList.refetch()}>
                Try again
              </Button>
            </Note>
          ) : zones.length === 0 ? (
            <Note>
              <span>{card.zoneList.name} has no active zones yet.</span>
              <TextLink onClick={() => leave(`/finance/service-zones/${zoneListId}`)}>
                Open the zone list →
              </TextLink>
            </Note>
          ) : levelZones.length === 0 ? (
            <Note>No zones priced for {levelName(sl)} yet — add a zone to start.</Note>
          ) : (
            levelZones.map((z) => {
              const r = rateFor(sl, z.id);
              const unsavedHere = draftDirty && draft?.sl === sl && draft?.to === z.id;
              return (
                <Row
                  key={z.id}
                  label={z.name}
                  selected={z.id === to}
                  meta={r ? `Base ${money(Number(r.baseRate))}` : 'Not priced'}
                  badges={
                    !r ? (
                      <Badge tone="warning">Not saved</Badge>
                    ) : unsavedHere ? (
                      <Badge tone="warning">Unsaved</Badge>
                    ) : undefined
                  }
                  onClick={() => pickCell({ to: z.id })}
                />
              );
            })
          )}
        </Step>

        {/* Step 4 */}
        <Step n={4} title="Price">
          {step4}
        </Step>
      </div>

      {pendingAction && (
        <ConfirmModal
          title="Discard unsaved changes?"
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          onCancel={() => setPendingAction(null)}
          onConfirm={() => {
            const { run } = pendingAction;
            setPendingAction(null);
            setDraft(null);
            run();
          }}
        >
          <p>
            Your price for{' '}
            <b className="text-foreground">
              {levelName(draft?.sl ?? null)} → {zoneName(draft?.to ?? null)}
            </b>{' '}
            hasn&rsquo;t been saved.
          </p>
        </ConfirmModal>
      )}

      {removingRate && (
        <ConfirmModal
          title="Remove this price?"
          confirmLabel="Remove price"
          pending={removeRate.isPending}
          error={removeRate.isError ? errorText(removeRate.error) : null}
          onCancel={() => setRemovingRate(null)}
          onConfirm={() => removeRate.mutate(removingRate)}
        >
          <p>
            The price for{' '}
            <b className="text-foreground">
              {removingRate.serviceLevel.name} → {removingRate.toZone.name}
            </b>{' '}
            will be deleted from this card.
          </p>
          {draftDirty &&
            draft?.sl === removingRate.serviceLevel.id &&
            draft?.to === removingRate.toZone.id && <p>Your unsaved changes to it will be discarded too.</p>}
        </ConfirmModal>
      )}

      {removingLevel && (
        <ConfirmModal
          title={`Remove ${removingLevel.name} from this card?`}
          confirmLabel="Remove"
          pending={removeLevel.isPending}
          error={removeLevel.isError ? errorText(removeLevel.error) : null}
          onCancel={() => setRemovingLevel(null)}
          onConfirm={() => removeLevel.mutate(removingLevel.id)}
        >
          <p>
            Its <b className="text-foreground">{removingLevel.count}</b> zone price
            {removingLevel.count === 1 ? '' : 's'} and its additional services will be deleted. The
            service level itself stays in the catalogue and on other cards.
          </p>
          {draftDirty && draft?.sl === removingLevel.id && (
            <p>Your unsaved changes for this level will be discarded too.</p>
          )}
        </ConfirmModal>
      )}

      {/* onSaved keeps the level listed even if its last service was just removed. */}
      {servicesFor && (
        <AdditionalServicesDialog
          key={servicesFor.id}
          cardId={cardId}
          level={servicesFor}
          saved={servicesByLevel.get(servicesFor.id) ?? []}
          onClose={() => setServicesFor(null)}
          onSaved={() => keepLevel(servicesFor.id)}
        />
      )}
    </div>
  );
}
