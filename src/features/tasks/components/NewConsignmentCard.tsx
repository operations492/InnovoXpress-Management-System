/**
 * New consignment — a modal, the same shell the edit card uses.
 *
 * This used to expand *in place* at the top of the list (a `grid-template-rows`
 * reveal that pushed the table down). It read as a page shifting under the
 * operator rather than a dialog opening, so it is a `Modal` now: same width as
 * the edit card, same single-column form, and Radix supplies the scrim, focus
 * trap, Esc-to-close and scroll lock that the hand-rolled panel never had.
 *
 * RHF-controlled. "Save & new" commits and clears; "Save consignment" commits
 * and closes.
 *
 * Two tabs: `Order` (the form) and `Quoted price` (the quote worked out from
 * that same form). The quote is saved only when "Save this quote with the
 * order" is ticked, and only after the order itself was created — if that
 * second save fails the window stays open in a post-create state that can
 * retry the quote but can never create the order a second time.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { CheckIcon } from 'lucide-react';
import { Button, Card, Checkbox, ConfirmDialog, Modal, Tabs } from '@/ui';
import { defaultWindows, EMPTY_TASK_FORM, missingRequired, taskFormSchema } from '@/domain/schemas';
import type { TaskFormValues } from '@/domain/schemas';
import type { Task, TaskItem } from '@/domain/types';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { useItemsEditor } from '../hooks/useItemsEditor';
import { TaskForm } from './TaskForm';
import { ItemsEditor } from './ItemsEditor';
import { ItemModal } from './ItemModal';
import { useClients, useServiceLevels } from '@/store/TasksProvider';
import { useQuoteDraft } from '@/features/quotes/useQuoteDraft';
import { quoteInputsFromForm, toSaveOrderPayload, type QuoteHandoff } from '@/features/quotes/quoteDraft';
import { HandoffBanner, OrderQuoteTab } from '@/features/quotes/components/OrderQuoteTab';
import { QuoteNote } from '@/features/quotes/components/QuoteEditor';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Resolves to the created task, or null if the server rejected it. */
  onCreate: (values: TaskFormValues, items: TaskItem[]) => Promise<Task | null>;
  /** Set when the order comes from Quick quote: prefilled form + the quote's draft. */
  handoff?: QuoteHandoff | null;
}

const TAB_ITEMS = [
  { value: 'order', label: 'Order' },
  { value: 'quote', label: 'Quoted price' },
];

/** The order exists; its quote did not save. */
interface PostCreate {
  id: string;
  orderNo: string;
  message: string;
}

const blankForm = (): TaskFormValues => ({ ...EMPTY_TASK_FORM, ...defaultWindows() });
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : 'Could not save the quote.');

export function NewConsignmentCard({ open, onClose, onCreate, handoff = null }: Props) {
  const qc = useQueryClient();
  const { flash } = useToast();
  const clients = useClients();
  const serviceLevelOptions = useServiceLevels().map((s) => ({ value: s.id, label: s.name }));
  const form = useForm<TaskFormValues>({ resolver: zodResolver(taskFormSchema), defaultValues: blankForm() });
  const items = useItemsEditor([]);

  const [tab, setTab] = useState<string>('order');
  /** The quote is only worked out once someone looks at it (or it came from Quick quote). */
  const [quoteTouched, setQuoteTouched] = useState(false);
  const [saveQuote, setSaveQuote] = useState(false);
  const [postCreate, setPostCreate] = useState<PostCreate | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const values = form.watch();
  const valuesKey = JSON.stringify(values);
  const inputs = useMemo(
    () => quoteInputsFromForm(values, clients),
    // `values` is a fresh object every render; its JSON is the real identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [valuesKey, clients],
  );
  const quote = useQuoteDraft({ inputs, enabled: open && quoteTouched });
  const { reset: resetQuote, recalculate } = quote;

  // A reopened dialog must be a blank draft, never the last one's leftovers —
  // or, from Quick quote, exactly the handed-over job and its draft. The quote
  // reset gets the inputs this form reset produces as its baseline, so the
  // form filling in is never mistaken for a customer change that wipes the draft.
  useEffect(() => {
    if (!open) return;
    const initial: TaskFormValues = { ...blankForm(), ...(handoff?.initialValues ?? {}) };
    form.reset(initial);
    items.reset([]);
    resetQuote(handoff?.draft ?? null, quoteInputsFromForm(initial, clients));
    setTab('order');
    setSaveQuote(!!handoff);
    setQuoteTouched(!!handoff);
    setPostCreate(null);
    setRetrying(false);
    setConfirmDiscard(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const clearAll = () => {
    const cleared = blankForm();
    form.reset(cleared);
    items.reset([]);
    // The next order never inherits this one's quote.
    resetQuote(null, quoteInputsFromForm(cleared, clients));
    setSaveQuote(false);
    setQuoteTouched(false);
    setTab('order');
  };

  const changeTab = (key: string) => {
    setTab(key);
    if (key === 'quote') setQuoteTouched(true);
  };

  // The backend refuses an order with no items and requires a client plus both
  // addresses. Checking here means a plain-language message instead of a 400.
  const blockers = [
    ...missingRequired(values),
    ...(items.items.length === 0 ? ['At least one item'] : []),
    ...(saveQuote ? quote.blockers.map((b) => `Quote: ${b}`) : []),
  ];
  const canSave = blockers.length === 0;

  /*
   * One create at a time.
   *
   * The buttons used to be disabled only while the form was incomplete, so a
   * double-click — or a second click while a slow request was still out —
   * created the order twice. Two guards, because they cover different gaps:
   * `saving` disables the buttons once React re-renders, and the ref stops a
   * second click that lands BEFORE that re-render, which a state value cannot
   * see yet.
   */
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);

  /**
   * Saves the quote against an order that now exists. On failure the window
   * enters the post-create state (and a 409 — the price moved — recalculates).
   */
  const saveQuoteFor = async (order: { id: string; orderNo: string }): Promise<boolean> => {
    const calc = quote.calc;
    if (!calc) {
      setPostCreate({ ...order, message: 'Recalculate the quote' });
      return false;
    }
    try {
      const dto = await api.saveOrderQuote(
        order.id,
        toSaveOrderPayload(quote.draft, calc, {
          fromQuickQuote: !!handoff,
          sourceQuoteId: handoff?.sourceQuoteId ?? null,
        }),
      );
      qc.setQueryData(['consignment-quotes', order.id], dto);
      void qc.invalidateQueries({ queryKey: ['saved-quotes'] });
      void qc.invalidateQueries({ queryKey: ['quote-report'] });
      const saved = dto.current;
      if (saved) flash(`Quote ${saved.ref} v${saved.version} saved with ${order.orderNo}.`);
      return true;
    } catch (e) {
      setPostCreate({ ...order, message: messageOf(e) });
      setTab('quote');
      if (e instanceof ApiError && e.status === 409) await recalculate();
      return false;
    }
  };

  const submit = (after: 'close' | 'new') =>
    form.handleSubmit(async (formValues) => {
      if (inFlight.current || postCreate) return;
      inFlight.current = true;
      setSaving(true);
      try {
        const created = await onCreate(formValues, items.items);
        // Leave the dialog open on failure so nothing typed is lost.
        if (created === null) return;
        if (saveQuote && !(await saveQuoteFor({ id: created.id, orderNo: created.orderNo }))) return;
        if (after === 'close') onClose();
        else clearAll();
      } finally {
        inFlight.current = false;
        setSaving(false);
      }
      // A field error is on the Order tab; show it rather than fail silently.
    }, () => setTab('order'));

  const saveClose = submit('close');
  const saveAnother = submit('new');

  const retryQuote = async () => {
    if (!postCreate || inFlight.current) return;
    inFlight.current = true;
    setRetrying(true);
    try {
      if (await saveQuoteFor({ id: postCreate.id, orderNo: postCreate.orderNo })) {
        setPostCreate(null);
        onClose();
      }
    } finally {
      inFlight.current = false;
      setRetrying(false);
    }
  };

  // A quote handed over from Quick quote and never saved there exists only in
  // this window; closing it without the order loses it.
  const requestClose = () => {
    if (handoff && handoff.sourceQuoteId === null && !postCreate) setConfirmDiscard(true);
    else onClose();
  };

  const showQuote = postCreate !== null || tab === 'quote';

  const footer = postCreate ? (
    <div className="flex flex-col gap-2">
      <QuoteNote tone="danger">
        Order {postCreate.orderNo} was saved, but its quote was not: {postCreate.message}
      </QuoteNote>
      <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
        {quote.blockers.length > 0 && (
          <span className="min-w-0 text-xs text-muted-foreground max-lg:order-first max-lg:basis-full">
            Still needed: {quote.blockers.join(', ')}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="utility" size="sm" className="max-md:h-9" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="max-md:h-9"
            disabled={quote.blockers.length > 0 || retrying}
            onClick={() => void retryQuote()}
          >
            Retry saving the quote
          </Button>
        </div>
      </div>
    </div>
  ) : (
    /*
      Wraps below 1024px; from lg up it is the single row it always was. While
      wrapped, the "Still needed" list takes its own line above the buttons, and
      the two save buttons travel together (ml-auto keeps them right-aligned
      whichever line they land on).
    */
    <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
      <Button variant="ghost" size="sm" className="max-md:h-9" onClick={requestClose}>
        Discard
      </Button>
      <div className="flex min-w-0 flex-col">
        <Checkbox
          checked={saveQuote}
          // From Quick quote the quote always goes with the order. Otherwise it
          // can be ticked once there is a price (and unticked at any time).
          disabled={!!handoff || (!quote.calc && !saveQuote)}
          onChange={(e) => setSaveQuote(e.target.checked)}
          label="Save this quote with the order"
        />
        {handoff && (
          <span className="text-xs text-muted-foreground">From a quick quote — the quote is saved with the order.</span>
        )}
      </div>
      {!canSave && (
        <span className="min-w-0 text-xs text-muted-foreground max-lg:order-first max-lg:basis-full">
          Still needed: {blockers.join(', ')}
        </span>
      )}
      <div className="ml-auto flex items-center gap-2">
        {/* A handoff is one caller's order — no "and another". */}
        {!handoff && (
          <Button
            variant="utility"
            size="sm"
            className="max-md:h-9"
            disabled={!canSave || saving}
            onClick={saveAnother}
          >
            Save &amp; new
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          className="max-md:h-9"
          disabled={!canSave || saving}
          onClick={saveClose}
          leadingIcon={<CheckIcon />}
        >
          {saving ? 'Saving…' : 'Save consignment'}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <Modal
        open={open}
        onClose={requestClose}
        // Wide on purpose: the form lays itself out in columns from about 900px
        // of its own width. On a smaller screen the dialog shrinks to fit and the
        // form drops back to one column on its own.
        width={1180}
        title="New consignment"
        tabs={postCreate ? undefined : <Tabs value={tab} onChange={changeTab} items={TAB_ITEMS} />}
        footer={footer}
      >
        {/* The form stays mounted on the quote tab: it is the quote's input. */}
        <div className={showQuote ? 'hidden' : 'flex flex-col gap-3'}>
          <HandoffBanner handoff={handoff} calc={quote.calc} />
          <TaskForm
            form={form}
            clients={clients}
            serviceLevelOptions={serviceLevelOptions}
            itemsSlot={
              /* "cubic" is gone — items carry weight and package type, not volume. */
              <Card
                title={
                  <span>
                    Items
                    <span aria-hidden className="ml-0.5 text-danger">
                      *
                    </span>
                    <span className="sr-only"> (at least one required)</span>
                  </span>
                }
              >
                <ItemsEditor items={items.items} onAdd={items.openAdd} onEdit={items.openEdit} onDelete={items.remove} />
              </Card>
            }
          />
        </div>

        {showQuote && <OrderQuoteTab mode="create" quote={quote} handoff={handoff} />}

        <ItemModal
          open={items.open}
          editing={items.editIndex != null}
          initial={items.initial}
          onClose={items.close}
          onSaveClose={(vals) => items.commit(vals, false)}
          onSaveAnother={(vals) => items.commit(vals, true)}
        />
      </Modal>

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard this order?"
        body="The quote from Quick quote was not saved and will be lost."
        confirmLabel="Discard"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}
