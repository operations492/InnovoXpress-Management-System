/**
 * Step 4: the five numbers for one (service level, delivery zone).
 *
 * Purely presentational. The editor owns which values are shown — the saved
 * rate, or the operator's unsaved edits — so this component cannot drift out of
 * step with the data by holding a copy of its own.
 */
import { Badge, Button, Input } from '@/ui';
import type { RouteRateDto } from '@/lib/api';
import { RATE_FIELDS, type RateFieldKey, type RateValues } from './rateValues';

export function RateForm({
  levelName,
  zoneName,
  saved,
  values,
  dirty,
  problem,
  saving,
  error,
  onChange,
  onSave,
  onDiscard,
  onRemove,
}: {
  levelName: string;
  zoneName: string;
  saved: RouteRateDto | null;
  values: RateValues;
  dirty: boolean;
  problem: string | null;
  saving: boolean;
  error: string | null;
  onChange: (key: RateFieldKey, value: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRemove: () => void;
}) {
  const canSave = dirty && problem === null && !saving;

  return (
    <form
      className="flex flex-col gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSave();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 break-words text-sm font-medium text-foreground">
          {levelName} <span className="text-muted-foreground">→</span> {zoneName}
        </p>
        {dirty ? (
          <Badge tone="warning">Unsaved changes</Badge>
        ) : saved ? (
          <Badge tone="info">Saved</Badge>
        ) : (
          <Badge tone="neutral">Not priced yet</Badge>
        )}
      </div>

      {RATE_FIELDS.map((f) => (
        <label key={f.key} className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{f.label}</span>
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              <Input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder="0"
                disabled={saving}
                value={values[f.key]}
                onChange={(e) => onChange(f.key, e.target.value)}
              />
            </span>
            <span className="w-12 shrink-0 font-mono text-[11px] text-muted-foreground">
              {f.unit}
            </span>
          </span>
          <span className="text-[10px] text-muted-foreground">{f.hint}</span>
        </label>
      ))}

      <p className="text-[10px] text-muted-foreground">
        Every freight item uses this price. Blank boxes other than the base price are saved as 0.
      </p>

      {dirty && problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {saved && (
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onRemove}>
            Remove price
          </Button>
        )}
        <div className="flex-1" />
        {dirty && (
          <Button type="button" variant="utility" size="sm" disabled={saving} onClick={onDiscard}>
            Discard changes
          </Button>
        )}
        <Button variant="primary" size="sm" type="submit" disabled={!canSave}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}
