/**
 * The after-hours range for one rate card: either the standard one from the
 * After hours extra, or this customer's own.
 *
 * Mount only while open: the choice and the times start from what is saved on
 * every opening, so Cancel genuinely discards.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Modal } from '@/ui';
import { api, type AfterHoursDto, type RateCardDetailDto } from '@/lib/api';
import { useToast } from '@/components/Toast';
import {
  AfterHoursFields,
  EMPTY_HOURS,
  describeHours,
  hasHours,
  hoursProblem,
} from '@/features/finance/components/ServiceHoursModal';
import { errorText } from './rateValues';

const sameHours = (a: AfterHoursDto, b: AfterHoursDto) =>
  a.weekdayFrom === b.weekdayFrom &&
  a.weekdayTo === b.weekdayTo &&
  a.weekendFrom === b.weekendFrom &&
  a.weekendTo === b.weekendTo &&
  a.weekendAllDay === b.weekendAllDay;

export function AfterHoursDialog({
  cardId,
  own,
  standard,
  onClose,
}: {
  cardId: string;
  /** This card's own range, or null when it follows the standard one. */
  own: AfterHoursDto | null;
  /** The After hours extra's range, or null when none is set. */
  standard: AfterHoursDto | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { flash } = useToast();

  const [useOwn, setUseOwn] = useState(own !== null);
  // Starting point for "set times for this customer": theirs, else a copy of the standard.
  const [value, setValue] = useState<AfterHoursDto>(own ?? standard ?? EMPTY_HOURS);

  const problem = useOwn
    ? (hoursProblem(value) ??
      (hasHours(value) ? null : 'Set at least one after-hours range, or use the standard times.'))
    : null;
  const changed = useOwn ? own === null || !sameHours(value, own) : own !== null;

  const save = useMutation({
    mutationFn: () => api.updateRateCard(cardId, { hours: useOwn ? value : null }),
    onSuccess: async (updated) => {
      // Write the answer into the card, and let the refetch land, before closing:
      // the header must never show the old range in between.
      qc.setQueryData<RateCardDetailDto>(['rateCard', cardId], (old) =>
        old ? { ...old, hours: updated.hours } : old,
      );
      await qc.invalidateQueries({ queryKey: ['rateCard', cardId] });
      flash('After-hours times saved');
      onClose();
    },
  });

  const close = () => {
    if (!save.isPending) onClose();
  };

  const standardText = standard
    ? describeHours(standard)
    : 'none are set on the Additional Services page';

  return (
    <Modal
      open
      onClose={close}
      title="After-hours times"
      width={560}
      footer={
        <>
          <Button variant="utility" size="sm" disabled={save.isPending} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!changed || problem !== null || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[11px] text-muted-foreground">
          A job requested inside these times gets the After-hours charge automatically. A range may
          cross midnight: 22:00–08:00 charges 22:00 but not 08:00.
        </p>

        <fieldset className="flex flex-col gap-2" disabled={save.isPending}>
          <legend className="sr-only">Which after-hours times apply</legend>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input
              type="radio"
              name="after-hours-source"
              className="mt-1"
              checked={!useOwn}
              onChange={() => setUseOwn(false)}
            />
            <span>
              Use the standard after-hours times{' '}
              <span className="text-muted-foreground">({standardText})</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input
              type="radio"
              name="after-hours-source"
              className="mt-1"
              checked={useOwn}
              onChange={() => setUseOwn(true)}
            />
            <span>Set times for this customer</span>
          </label>
        </fieldset>

        <div className="rounded-md border bg-muted/40 p-3">
          <AfterHoursFields
            value={useOwn ? value : (standard ?? EMPTY_HOURS)}
            onChange={setValue}
            disabled={!useOwn || save.isPending}
          />
        </div>

        {problem && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        {save.isError && (
          <p role="alert" className="text-xs text-destructive">
            Couldn&rsquo;t save: {errorText(save.error)}
          </p>
        )}
      </div>
    </Modal>
  );
}
