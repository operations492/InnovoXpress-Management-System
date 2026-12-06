/**
 * Extra-service prices for one service level on one rate card.
 *
 * Mount this only while it is open. Its drafts live in its own state, so every
 * opening starts from what is saved — an abandoned edit can never reappear.
 *
 * The rows are always the same: every active extra in the catalogue, in the
 * order the server sends them. Nothing is added to or dropped from the list by
 * typing; an empty box simply means "charge the standard price".
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Input, Modal } from '@/ui';
import { api, type CardServiceDto } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { errorText, money } from './rateValues';
import { TextLink } from './StepPanel';

const stored = (s: CardServiceDto): string =>
  s.override === null || s.override.rate === null || s.override.rate === undefined
    ? ''
    : String(s.override.rate);

/** '' → null (use standard). Anything else is a number, possibly NaN. */
const parsed = (text: string): number | null => (text.trim() === '' ? null : Number(text));

export function ExtrasDialog({
  cardId,
  level,
  onClose,
  onManage,
}: {
  cardId: string;
  level: { id: string; name: string };
  onClose: () => void;
  /** Leave for the Additional Services page (the editor guards its own edits). */
  onManage: () => void;
}) {
  const qc = useQueryClient();
  const { flash } = useToast();
  const key = ['cardServices', cardId, level.id];

  const services = useQuery({
    queryKey: key,
    queryFn: () => api.listCardServices(cardId, level.id),
  });

  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const rows = services.data ?? [];
  const shown = (s: CardServiceDto) => drafts[s.id] ?? stored(s);
  const isChanged = (s: CardServiceDto) => parsed(shown(s)) !== parsed(stored(s));
  const changed = rows.filter(isChanged);
  const invalid = changed.some((s) => {
    const v = parsed(shown(s));
    return v !== null && (!Number.isFinite(v) || v < 0);
  });

  const save = useMutation({
    mutationFn: () =>
      api.putCardServices(cardId, {
        serviceLevelId: level.id,
        prices: changed.map((s) => ({ additionalServiceId: s.id, rate: parsed(shown(s)) })),
      }),
    onSuccess: (list) => {
      // The response is the truth for this level; nothing to refetch or flash.
      qc.setQueryData(key, list);
      flash(`Extras saved for ${level.name}`);
      onClose();
    },
  });

  const close = () => {
    if (!save.isPending) onClose();
  };

  const count = changed.length;

  return (
    <Modal
      open
      onClose={close}
      title={`Extras — ${level.name}`}
      width={680}
      footer={
        <>
          <Button variant="utility" size="sm" disabled={save.isPending} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={count === 0 || invalid || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending
              ? 'Saving…'
              : count === 0
                ? 'Save'
                : `Save (${count} change${count === 1 ? '' : 's'})`}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[11px] text-muted-foreground">
        What this customer pays for each extra on <b className="text-foreground">{level.name}</b>{' '}
        jobs. Leave a box empty to charge the standard price from the Additional Services page.
      </p>

      {services.isPending ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Loading extras…</p>
      ) : services.isError ? (
        <div className="flex flex-col items-center gap-2 py-8">
          <p role="alert" className="text-sm text-destructive">
            Couldn&rsquo;t load the extras: {errorText(services.error)}
          </p>
          <Button variant="utility" size="sm" onClick={() => void services.refetch()}>
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          There are no active extras in the catalogue yet.
        </p>
      ) : (
        <ul className="flex flex-col sm:max-h-[440px] sm:overflow-auto">
          {rows.map((s) => {
            const value = shown(s);
            const edited = isChanged(s);
            const automatic = s.trigger !== 'MANUAL';
            return (
              <li
                key={s.id}
                className="flex flex-col gap-2 border-b py-2.5 last:border-b-0 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words text-sm text-foreground">{s.name}</span>
                    {automatic && <Badge tone="info">Automatic</Badge>}
                    {edited && <Badge tone="warning">Changed</Badge>}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {s.defaultRate === null ? 'No standard price' : `Standard: ${money(s.defaultRate)}`}
                  </span>
                  {automatic && (
                    <span className="text-[10px] text-muted-foreground">
                      {s.trigger === 'AFTER_HOURS'
                        ? 'Added automatically when the requested time is in the after-hours range'
                        : 'Added automatically by the system'}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="w-32">
                    <Input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      aria-label={`${s.name} price for ${level.name}`}
                      placeholder="Uses standard"
                      disabled={save.isPending}
                      value={value}
                      onChange={(e) => {
                        const next = e.target.value;
                        setDrafts((prev) => ({ ...prev, [s.id]: next }));
                      }}
                    />
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={value === '' || save.isPending}
                    onClick={() => setDrafts((prev) => ({ ...prev, [s.id]: '' }))}
                  >
                    Use standard
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {invalid && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          Prices must be numbers, 0 or more. Leave a box empty for the standard price.
        </p>
      )}
      {save.isError && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          Couldn&rsquo;t save: {errorText(save.error)}. Your changes are still here.
        </p>
      )}

      <div className="mt-3 flex flex-col gap-1">
        {count > 0 ? (
          <span className="font-mono text-[11px] text-muted-foreground">
            Save or cancel your changes to manage extras.
          </span>
        ) : (
          <TextLink onClick={onManage}>Manage extras on the Additional Services page →</TextLink>
        )}
      </div>
    </Modal>
  );
}
