/**
 * Task Card — the editable record modal: the order form with its Items card, and
 * a `Quoted price` tab that works out (and optionally saves a new version of)
 * the order's quote from that same form. Attachments and History live in
 * ViewTaskModal. Footer: Close · Save this quote with the order · More
 * (label/docket/POD report/change status) · Save & Close. Once an order has
 * moved (not UNASSIGNED/ASSIGNED) the form is read-only and the footer keeps
 * only Close and More.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Checkbox, Icon, Modal, Popover, StatusChip, Tabs } from '@/ui';
import { customerMissing, taskFormSchema } from '@/domain/schemas';
import type { TaskFormValues } from '@/domain/schemas';
import { defaultWindows, EMPTY_TASK_FORM } from '@/domain/schemas';
import { taskToFormValues } from '@/domain/mutations';
import type { Task, TaskItem } from '@/domain/types';
import { isEditable, statusLabel } from '@/domain/status';
import { useToast } from '@/components/Toast';
import { useItemsEditor } from '../hooks/useItemsEditor';
import { TaskForm } from './TaskForm';
import { ItemsEditor } from './ItemsEditor';
import { ApiError, api } from '@/lib/api';
import { printDocument } from '@/lib/print';
import { ItemModal } from './ItemModal';
import { useClients, useServiceLevels } from '@/store/TasksProvider';
import { useQuoteDraft } from '@/features/quotes/useQuoteDraft';
import {
  EMPTY_INPUTS,
  draftFromStoredQuote,
  quoteInputsFromForm,
  toSaveOrderPayload,
} from '@/features/quotes/quoteDraft';
import { OrderQuoteTab } from '@/features/quotes/components/OrderQuoteTab';
import { QuoteNote } from '@/features/quotes/components/QuoteEditor';
import { useAlerts } from '@/store/alertsContext';
import { useOpsLog } from '@/features/opsLog/useOpsLog';
import type { ViewTaskTab } from './ViewTaskModal';

/**
 * AlertsProvider hosts the order view and its openOrder also takes the tab to
 * open on; alertsContext still declares only the id, so it is widened here.
 */
type OpenOrderOn = (consignmentId: string, opts?: { tab?: ViewTaskTab }) => void;

interface TaskCardModalProps {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  /** Resolves false when the order did not save (the action has already said why). */
  onSave: (id: string, values: TaskFormValues, items: TaskItem[]) => Promise<boolean> | void;
  onChangeStatus: (id: string) => void;
}

const TAB_ITEMS = [
  { value: 'order', label: 'Order' },
  { value: 'quote', label: 'Quoted price' },
];

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function TaskCardModal({ open, task, onClose, onSave, onChangeStatus }: TaskCardModalProps) {
  const { flash } = useToast();
  const qc = useQueryClient();
  const clients = useClients();
  // Passed so the edit window shows the Service level box too. It always loaded
  // and saved the level; it simply never drew the control to change it.
  const serviceLevelOptions = useServiceLevels().map((s) => ({ value: s.id, label: s.name }));
  const form = useForm<TaskFormValues>({ resolver: zodResolver(taskFormSchema), defaultValues: { ...EMPTY_TASK_FORM, ...defaultWindows() } });
  const items = useItemsEditor(task?.items ?? []);
  const [moreOpen, setMoreOpen] = useState(false);

  /*
   * Ops Log. The order view that shows it is hosted by AlertsProvider (ops users
   * only); with no host there is nowhere to open it, so the item and its count
   * are left out and nothing is fetched. Works the same while the form is read-only.
   */
  const alerts = useAlerts();
  const openOrderOn = alerts?.openOrder as OpenOrderOn | undefined;
  const opsLog = useOpsLog(open && openOrderOn ? task?.id : null);
  const opsLogTotal = opsLog.data?.summary.total ?? 0;

  /*
   * Quote state. Every hook sits above the `if (!task) return null` below
   * (rules of hooks) and is written to cope with no task.
   */
  const [tab, setTab] = useState<string>('order');
  /** The quote is only worked out once someone opens its tab. */
  const [quoteTouched, setQuoteTouched] = useState(false);
  const [saveQuote, setSaveQuote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [quoteSaveError, setQuoteSaveError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const orderQuotesQuery = useQuery({
    queryKey: ['consignment-quotes', task?.id ?? ''],
    queryFn: () => api.getOrderQuotes(task!.id),
    enabled: open && !!task,
  });
  const orderQuotes = orderQuotesQuery.data ?? null;
  const locked = orderQuotes?.locked ?? false;
  /** Loaded and not locked: a new version may be worked out and saved. */
  const quoteAvailable = orderQuotesQuery.isSuccess && !locked;

  const values = form.watch();
  const valuesKey = JSON.stringify(values);
  const inputs = useMemo(
    () => (task ? quoteInputsFromForm(values, clients) : EMPTY_INPUTS),
    // `values` is a fresh object every render; its JSON is the real identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [task, valuesKey, clients],
  );
  const quote = useQuoteDraft({
    inputs,
    enabled: open && !!task && quoteTouched && quoteAvailable,
  });
  const { reset: resetQuote, recalculate } = quote;

  useEffect(() => {
    if (open && task) {
      form.reset(taskToFormValues(task));
      items.reset(task.items);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task]);

  // A different order (or a reopen) starts on the Order tab with nothing ticked.
  // Keyed on the id, not the object, so a refetch of the same order never
  // throws the operator off the tab they are on.
  const taskId = task?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setTab('order');
    setQuoteTouched(false);
    setSaveQuote(false);
    setQuoteSaveError(null);
  }, [open, taskId]);

  // Seed the editor once per order, when its quotes first load: the current
  // version's draft, against the inputs the form reset produces — so the form
  // filling in never reads as a customer/level change that wipes the draft.
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      seededFor.current = null;
      return;
    }
    if (!task || !orderQuotesQuery.isSuccess || seededFor.current === task.id) return;
    seededFor.current = task.id;
    const current = orderQuotesQuery.data.current;
    resetQuote(
      current ? draftFromStoredQuote(current).draft : null,
      quoteInputsFromForm(taskToFormValues(task), clients),
    );
  }, [open, task, orderQuotesQuery.isSuccess, orderQuotesQuery.data, clients, resetQuote]);

  if (!task) return null;

  const changeTab = (key: string) => {
    setTab(key);
    if (key === 'quote') setQuoteTouched(true);
  };

  /**
   * The edit window's own required check. It does not run missingRequired (an
   * older order saved without a level must still be editable), but an order can
   * never be saved without a customer: there is no walk-in to fall back on.
   */
  const orderBlockers = customerMissing(values);
  /**
   * Only UNASSIGNED and ASSIGNED orders can be edited; the backend refuses any
   * other PUT with a 409. Past that the card stays open for printing, documents
   * and status changes, but the form is read-only and there is nothing to save.
   */
  const editable = isEditable(task.status);
  const canTick = quoteAvailable && quote.calc !== null;
  /** Only while it can still be saved: a quote that became locked is not attempted. */
  const savingQuote = saveQuote && quoteAvailable;
  const quoteBlocked = savingQuote && quote.blockers.length > 0;
  const checkboxLabel = orderQuotesQuery.isError
    ? 'Quote unavailable'
    : locked
      ? 'Quote locked'
      : 'Save this quote with the order';

  /**
   * Saving the order can move it away from its saved quote (an address, the
   * level, the customer), and the quotes payload is where `changedSinceQuote`,
   * the lock and the price log come from. Without this a reopen inside the
   * 30 s staleTime would show the pre-edit copy and no "changed since quote".
   */
  const refreshQuotes = () =>
    void qc.invalidateQueries({ queryKey: ['consignment-quotes', task.id] });

  const submit = form.handleSubmit(async (formValues) => {
    if (orderBlockers.length > 0) return;
    // Unticked: exactly what Save & Close always did, then drop the cached quotes.
    if (!savingQuote) {
      void Promise.resolve(onSave(task.id, formValues, items.items)).finally(refreshQuotes);
      onClose();
      return;
    }
    if (quoteBlocked || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setQuoteSaveError(null);
    try {
      const ok = await onSave(task.id, formValues, items.items);
      // The order did not save: stay open; the action already flashed why.
      if (ok === false) return;
      const calc = quote.calc;
      if (!calc) {
        refreshQuotes();
        return;
      }
      try {
        const dto = await api.saveOrderQuote(
          task.id,
          toSaveOrderPayload(quote.draft, calc, { fromQuickQuote: false, sourceQuoteId: null }),
        );
        qc.setQueryData(['consignment-quotes', task.id], dto);
        void qc.invalidateQueries({ queryKey: ['saved-quotes'] });
        void qc.invalidateQueries({ queryKey: ['quote-report'] });
        if (dto.current) flash(`Quote ${dto.current.ref} v${dto.current.version} saved.`);
        onClose();
      } catch (e) {
        // The order saved even though its quote did not.
        refreshQuotes();
        setQuoteSaveError(messageOf(e));
        setTab('quote');
        // The price moved since it was worked out (a card, a rate or the order).
        if (e instanceof ApiError && e.status === 409) await recalculate();
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
    // A field error is on the Order tab; show it rather than fail silently.
  }, () => setTab('order'));

  return (
    <Modal
      open={open}
      onClose={onClose}
      // As wide as the New consignment window, so editing an order shows the same
      // column layout it was created in; a small screen still shrinks it to fit.
      width={1180}
      title={
        // Wraps so a long client ref pushes the status chip to a second line on a
        // phone instead of past the close button; a ref with no spaces may break.
        <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 [overflow-wrap:anywhere]">
          {/* The client's own reference, never the database id — that is noise to
              an operator and it is not what anyone quotes on the phone. Falls back
              to the generated consignment number when the client gave no ref. */}
          {task.externalId ? `Ref ${task.externalId}` : task.orderNo || 'New task'}
          <StatusChip status={task.status} />
        </span>
      }
      tabs={<Tabs value={tab} onChange={changeTab} items={TAB_ITEMS} />}
      footer={
        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <Button variant="utility" size="sm" className="max-md:h-9" onClick={onClose}>
            Close
          </Button>
          {editable && (
            <Checkbox
              checked={savingQuote}
              disabled={!canTick}
              onChange={(e) => setSaveQuote(e.target.checked)}
              label={checkboxLabel}
            />
          )}
          {editable && (orderBlockers.length > 0 || quoteBlocked) && (
            <span className="min-w-0 text-xs text-muted-foreground max-lg:order-first max-lg:basis-full">
              Still needed: {[...orderBlockers, ...(quoteBlocked ? quote.blockers : [])].join(', ')}
            </span>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Popover
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              align="right"
              width={200}
              trigger={
                <Button variant="utility" size="sm" className="max-md:h-9" onClick={() => setMoreOpen((o) => !o)}>
                  More
                </Button>
              }
            >
              <div className="py-1">
                <button className="ix-reset-btn ix-menu-item" onClick={() => { setMoreOpen(false); printDocument(() => api.labelPdf(task.id), flash); }}>
                  <Icon name="receipt" size={15} /> Shipping Label
                </button>
                <button className="ix-reset-btn ix-menu-item" onClick={() => { setMoreOpen(false); printDocument(() => api.docketPdf(task.id), flash); }}>
                  <Icon name="note" size={15} /> Delivery Docket
                </button>
                {/* Only once delivered — the endpoint is a 409 until then. */}
                {task.status === 'DELIVERED' && (
                  <button className="ix-reset-btn ix-menu-item" onClick={() => { setMoreOpen(false); printDocument(() => api.podReportPdf(task.id), flash); }}>
                    <Icon name="camera" size={15} /> POD Report
                  </button>
                )}
                <div className="my-1 border-t" />
                {openOrderOn && (
                  <button className="ix-reset-btn ix-menu-item" onClick={() => { setMoreOpen(false); openOrderOn(task.id, { tab: 'opsLog' }); }}>
                    <Icon name="message" size={15} /> Ops Log{opsLogTotal > 0 ? ` (${opsLogTotal})` : ''}
                  </button>
                )}
                <button className="ix-reset-btn ix-menu-item" onClick={() => { setMoreOpen(false); onChangeStatus(task.id); }}>
                  <Icon name="refresh" size={15} /> Change Status
                </button>
              </div>
            </Popover>
            {editable && (
              <Button
                variant="primary"
                size="sm"
                className="max-md:h-9"
                disabled={orderBlockers.length > 0 || quoteBlocked || saving}
                onClick={submit}
              >
                {saving ? 'Saving…' : 'Save & Close'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {/* The form stays mounted on the quote tab: it is the quote's input. */}
      <div className={tab === 'quote' ? 'hidden' : undefined}>
        {!editable && (
          <div role="status" className="mb-3">
            <QuoteNote tone="info" icon={<Icon name="note" size={15} />}>
              {statusLabel(task.status)} — this order can no longer be edited. Printing, documents and status
              changes still work.
            </QuoteNote>
          </div>
        )}
        {/* A disabled fieldset disables every native control beneath it — inputs,
            selects, the address picker's button, the item buttons — so a moved order
            cannot be half-edited (a pin dragged) only to be refused on Save.
            `contents` keeps it out of the layout. */}
        <fieldset disabled={!editable} className="contents min-w-0 border-0 p-0 m-0">
          <TaskForm
            form={form}
            clients={clients}
            serviceLevelOptions={serviceLevelOptions}
            customerLocked={!editable}
            savedDistance={{
              km: task.billableDistanceKm ?? null,
              dispatchLat: task.dispatchLat,
              dispatchLng: task.dispatchLng,
              destLat: task.destLat,
              destLng: task.destLng,
            }}
            itemsSlot={
              <Card title="Items">
                <ItemsEditor
                  items={items.items}
                  onAdd={items.openAdd}
                  onEdit={items.openEdit}
                  onDelete={items.remove}
                />
              </Card>
            }
          />
        </fieldset>
      </div>

      {tab === 'quote' && (
        <div className="flex flex-col gap-3">
          {quoteSaveError && (
            <QuoteNote tone="danger">The order was saved, but its quote was not: {quoteSaveError}</QuoteNote>
          )}
          <OrderQuoteTab
            key={task.id}
            mode="edit"
            consignmentId={task.id}
            quote={quote}
            orderQuotes={orderQuotes}
            orderQuotesStatus={orderQuotesQuery.isPending ? 'pending' : orderQuotesQuery.isError ? 'error' : 'success'}
            orderQuotesError={orderQuotesQuery.isError ? messageOf(orderQuotesQuery.error) : null}
          />
        </div>
      )}

      <ItemModal
        open={items.open}
        editing={items.editIndex != null}
        initial={items.initial}
        onClose={items.close}
        onSaveClose={(v) => items.commit(v, false)}
        onSaveAnother={(v) => items.commit(v, true)}
      />
    </Modal>
  );
}
