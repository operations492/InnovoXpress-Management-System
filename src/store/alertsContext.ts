import { createContext, useContext } from 'react';
import type { AlertDto, AlertsMeta, AlertSeverity } from '@/domain/alerts';

/* The alerts context lives apart from AlertsProvider so the pop-up and centre
   components can read it without importing the provider (no import cycle). */

export interface Pop {
  key: string;
  id: string;
  severity: AlertSeverity;
}

export interface AlertsValue {
  open: AlertDto[];
  resolvedToday: AlertDto[];
  meta: AlertsMeta | null;
  loaded: boolean;
  failed: boolean;
  /** Server-corrected now, ticking every 30 s, for "12 min ago" style counters. */
  nowMs: number;
  meId: string;
  busyId: string | null;
  /** Pop-ups currently shown, newest first, and how many more are waiting. */
  pops: { alert: AlertDto; pop: Pop }[];
  morePops: number;
  hidePop: (key: string) => void;
  centreOpen: boolean;
  setCentreOpen: (open: boolean) => void;
  claim: (a: AlertDto) => Promise<boolean>;
  snooze: (a: AlertDto, minutes: 15 | 30 | 60) => Promise<boolean>;
  dismiss: (a: AlertDto, reason: string) => Promise<boolean>;
  openOrder: (consignmentId: string) => void;
  openLiveLocation: (consignmentId: string) => void;
  openAssign: (consignmentId: string) => void;
  openChat: (a: AlertDto) => Promise<void>;
}

export const AlertsContext = createContext<AlertsValue | null>(null);

/** Null outside the provider or for non-ops users — callers render nothing then. */
export function useAlerts(): AlertsValue | null {
  return useContext(AlertsContext);
}
