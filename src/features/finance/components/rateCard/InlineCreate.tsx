/**
 * The small form behind a dropdown's "+ Create a new …" choice: a name,
 * optionally a standard price, then "Create and add" or Cancel.
 *
 * Mount it only while shown, so each opening starts empty. The caller owns the
 * request; this only collects and checks the two values.
 */
import { useState, type FormEvent } from 'react';
import { Button, Input } from '@/ui';

export function InlineCreate({
  title,
  nameLabel,
  priceLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  title: string;
  /** Accessible name of the name box, e.g. "New service level name". */
  nameLabel: string;
  /** When set, a price box is shown too. Empty means "no standard price". */
  priceLabel?: string;
  pending: boolean;
  error: string | null;
  onSubmit: (v: { name: string; price: number | null }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');

  const trimmed = name.trim();
  const priceValue = priceLabel && price.trim() !== '' ? Number(price) : null;
  const priceBad = priceValue !== null && (!Number.isFinite(priceValue) || priceValue < 0);
  const canSubmit = trimmed !== '' && !priceBad && !pending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (canSubmit) onSubmit({ name: trimmed, price: priceValue });
  };

  return (
    <form
      aria-label={title}
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-md border bg-card p-2.5"
    >
      <span className="text-[11px] font-medium text-foreground">{title}</span>
      <Input
        aria-label={nameLabel}
        placeholder="Name"
        autoFocus
        disabled={pending}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      {priceLabel && (
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {priceLabel}
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            prepend="$"
            placeholder="No standard price"
            disabled={pending}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
      )}
      {priceBad && (
        <p role="alert" className="text-xs text-destructive">
          The standard price must be a number, 0 or more.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          Couldn&rsquo;t create it: {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={!canSubmit}>
          {pending ? 'Creating…' : 'Create and add'}
        </Button>
        <Button type="button" variant="utility" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
