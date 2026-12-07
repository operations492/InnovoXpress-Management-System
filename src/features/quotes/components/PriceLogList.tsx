/*
 * Price log rows — append-only history of quote saves, changed values and
 * invoice price switches. The server writes `message`; this only lays it out.
 */
import { useState } from 'react';
import { Button } from '@/ui';
import type { PriceLogDto } from '@/lib/api';
import { when, who } from '../format';

export interface PriceLogListProps {
  rows: PriceLogDto[];
  limit?: number;
  empty?: string;
}

export function PriceLogList({ rows, limit, empty }: PriceLogListProps) {
  const [showAll, setShowAll] = useState(false);
  if (!rows.length) {
    return <p className="text-sm text-muted-foreground">{empty ?? 'No price changes recorded.'}</p>;
  }
  const capped = limit !== undefined && rows.length > limit && !showAll;
  const shown = capped ? rows.slice(0, limit) : rows;
  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col gap-1.5 text-sm">
        {shown.map((r) => (
          <li key={r.id} className="flex flex-wrap gap-x-1.5">
            <span className="tabular-nums text-muted-foreground">{when(r.at)}</span>
            <span className="text-muted-foreground">·</span>
            <span className="font-medium">{who(r.actor)}</span>
            <span className="text-muted-foreground">·</span>
            <span className="min-w-0">{r.message}</span>
          </li>
        ))}
      </ul>
      {capped && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            Show all ({rows.length})
          </Button>
        </div>
      )}
    </div>
  );
}
