/*
 * A quote's versions, newest first. Selecting one is the caller's business —
 * an old version always opens read-only, never as something to re-save.
 */
import { Badge, Button } from '@/ui';
import type { QuoteSummaryDto } from '@/lib/api';
import { money, when } from '../format';

export interface QuoteVersionsListProps {
  versions: QuoteSummaryDto[];
  selectedId: string | null;
  onSelect(id: string): void;
}

export function QuoteVersionsList({ versions, selectedId, onSelect }: QuoteVersionsListProps) {
  if (!versions.length) return null;
  return (
    <ul className="flex flex-col gap-1">
      {versions.map((v) => {
        const selected = v.id === selectedId;
        return (
          <li key={v.id}>
            <Button
              variant={selected ? 'utility' : 'ghost'}
              size="sm"
              aria-pressed={selected}
              onClick={() => onSelect(v.id)}
              className="w-full justify-start gap-2 font-normal"
            >
              <span className="tabular-nums">
                v{v.version} · {money(v.total)} · {v.createdBy} · {when(v.createdAt)}
              </span>
              {v.isCurrent && <Badge tone="accent">Current</Badge>}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
