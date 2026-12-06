import { useCallback, useMemo, useState, type ReactNode } from 'react';

import { addressLine, canDelete, type Client } from '@/domain/client';
import { PHONE_QUERY, useMediaQuery } from '@/lib/useMediaQuery';
import { useAuth } from '@/state/AuthProvider';
import { useClientsStore } from '@/store/ClientsProvider';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Icon,
  IconButton,
  Input,
  Popover,
  type ColumnDef,
} from '@/ui';

import { ClientFormDialog } from './components/ClientFormDialog';
import { useClientActions } from './hooks/useClientActions';

/**
 * Clients — admin only.
 *
 * A client is a name, a frozen-once-used code, an active flag and an optional
 * billing address. It prints as the Bill To block on the client's invoices. It is
 * no longer copied into a consignment's sender — that prefill was removed on
 * purpose — so a missing one matters for billing, not for logging orders.
 */
export function ClientsPage() {
  const { user: me } = useAuth();
  const store = useClientsStore();
  const actions = useClientActions();
  const phone = useMediaQuery(PHONE_QUERY);

  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [dialog, setDialog] = useState<{ mode: 'create' | 'edit'; client: Client | null } | null>(
    null,
  );
  const [confirm, setConfirm] = useState<Client | null>(null);
  const [deleting, setDeleting] = useState(false);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return store.clients.filter((c) => {
      if (!showInactive && !c.active) return false;
      if (!needle) return true;
      return c.name.toLowerCase().includes(needle) || c.code.toLowerCase().includes(needle);
    });
  }, [store.clients, q, showInactive]);

  /** The per-client handlers, shared by the table row's menu and the phone card's buttons. */
  const handlersFor = useCallback(
    (c: Client): ClientActionHandlers => ({
      onEdit: () => setDialog({ mode: 'edit', client: c }),
      onToggleActive: () => void actions.setActive(c, !c.active),
      onDelete: () => setConfirm(c),
    }),
    [actions],
  );

  /** One action menu per client, for the table row. */
  const renderActions = useCallback(
    (c: Client) => <RowActions client={c} {...handlersFor(c)} />,
    [handlersFor],
  );

  /** The same actions as visible buttons for the phone card — a lone "▾" there is undiscoverable. */
  const renderCardActions = useCallback(
    (c: Client) => <CardActions client={c} {...handlersFor(c)} />,
    [handlersFor],
  );

  const columns = useMemo<ColumnDef<Client>[]>(
    () => [
      {
        key: 'name',
        header: 'Client',
        render: (c) => (
          <span className="flex flex-col">
            <span className="text-[13.5px] text-foreground">{c.name}</span>
            <span className="font-mono text-[11.5px] text-muted-foreground">{c.code}</span>
          </span>
        ),
      },
      {
        key: 'address',
        header: 'Billing address',
        render: (c) => (
          <BillingAddress
            client={c}
            lineClassName="block max-w-[220px] truncate text-[12.5px] text-body sm:max-w-[420px]"
          />
        ),
      },
      {
        key: 'status',
        header: 'Status',
        width: 110,
        render: (c) => <ClientStatus client={c} />,
      },
      {
        key: 'usageCount',
        header: 'Orders',
        width: 90,
        align: 'right',
        render: (c) => (
          <span className="font-mono text-[12.5px] tabular-nums text-body">{c.usageCount}</span>
        ),
      },
      {
        key: '__actions',
        header: '',
        width: 56,
        align: 'right',
        render: (c) => renderActions(c),
      },
    ],
    [renderActions],
  );

  /**
   * Courtesy only — the backend refuses every write from a non-admin. Placed
   * after every hook, so an admin and a non-admin render the same hook count.
   */
  if (me.role !== 'admin') {
    return (
      <div className="p-3 sm:p-6">
        <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center sm:p-8">
          <Icon name="building" size={22} />
          <h1 className="mt-3 font-display text-[17px] font-bold text-foreground">Not available</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Client management is restricted to administrators.
          </p>
        </div>
      </div>
    );
  }

  const inactiveCount = store.clients.filter((c) => !c.active).length;
  const emptyText = q.trim() ? 'No client matches that search.' : 'No clients yet.';

  return (
    <div className="flex flex-col gap-4 p-3 sm:p-4">
      <div>
        <h1 className="font-display text-[22px] font-bold tracking-tight text-foreground">
          Clients
        </h1>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          Accounts orders are logged against. The address is the billing address on their invoices.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-3 py-3 sm:px-4">
          <span className="min-w-0 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
            {rows.length} {rows.length === 1 ? 'client' : 'clients'}
            {inactiveCount > 0 && !showInactive ? ` · ${inactiveCount} inactive hidden` : ''}
          </span>
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<Icon name="plus" size={15} />}
            onClick={() => setDialog({ mode: 'create', client: null })}
          >
            New client
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
          {/* Full row on phones; `contents` from sm up leaves the desktop layout untouched. */}
          <div className="w-full sm:contents">
            <Input
              icon={<Icon name="search" size={15} />}
              placeholder="Search name or code"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Button
            variant={showInactive ? 'primary' : 'utility'}
            size="sm"
            onClick={() => setShowInactive((s) => !s)}
          >
            {showInactive ? 'Showing inactive' : 'Show inactive'}
          </Button>
        </div>

        {store.error ? (
          <p role="alert" className="p-4 text-center text-[13px] text-danger sm:p-6">
            Could not load clients: {store.error.message}
          </p>
        ) : store.loading ? (
          <p className="p-4 text-center text-[13px] text-muted-foreground sm:p-6">Loading…</p>
        ) : phone ? (
          /* Phones get cards: in the table the actions and most columns sit off-screen
             to the right. `phone` is false in jsdom, so tests keep seeing the table. */
          rows.length === 0 ? (
            <p className="p-4 text-center text-[13px] text-muted-foreground">{emptyText}</p>
          ) : (
            <ClientCardList rows={rows} renderActions={renderCardActions} />
          )
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(c: Client) => c.id}
            emptyText={emptyText}
          />
        )}
      </div>

      {dialog && (
        <ClientFormDialog
          open
          mode={dialog.mode}
          client={dialog.client}
          onClose={() => setDialog(null)}
          onCreate={(payload) => actions.create(payload)}
          onUpdate={(id, patch) => {
            const target = store.clients.find((c) => c.id === id);
            return target ? actions.save(target, patch) : Promise.resolve(null);
          }}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={`Delete ${confirm?.name ?? ''}?`}
        busy={deleting}
        body={
          <>
            This removes the client and its stored address for good. Orders already logged against
            it, and invoices already raised for it, are unaffected.
          </>
        }
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (!confirm) return;
          setDeleting(true);
          await actions.remove(confirm);
          setDeleting(false);
          setConfirm(null);
        }}
      />
    </div>
  );
}

/** Billing address line, or a muted placeholder. Shared by the table cell and the phone card. */
function BillingAddress({ client, lineClassName }: { client: Client; lineClassName: string }) {
  const line = addressLine(client);
  return line ? (
    <span className={lineClassName} title={line}>
      {line}
    </span>
  ) : (
    <span className="text-[12.5px] text-muted-foreground">No billing address</span>
  );
}

/** Active / Inactive dot. Shared by the table cell and the phone card. */
function ClientStatus({ client }: { client: Client }) {
  return client.active ? (
    <span className="flex items-center gap-1.5 text-[12.5px] text-success">
      <span className="inline-block size-2 rounded-full bg-success" />
      Active
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
      <span className="inline-block size-2 rounded-full bg-muted-foreground/50" />
      Inactive
    </span>
  );
}

/** The phone layout: the table's columns stacked into one card per client. */
function ClientCardList({
  rows,
  renderActions,
}: {
  rows: Client[];
  renderActions: (c: Client) => ReactNode;
}) {
  return (
    <ul className="flex flex-col gap-2 p-2">
      {rows.map((c) => (
        <li key={c.id} className="rounded-lg border bg-card p-3 text-[12.5px] shadow-xs">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-foreground">{c.name}</div>
              <div className="font-mono text-[11px] text-muted-foreground">{c.code}</div>
            </div>
            <div className="shrink-0">
              <ClientStatus client={c} />
            </div>
          </div>
          <div className="mt-2 flex min-w-0 flex-col gap-0.5">
            <BillingAddress client={c} lineClassName="block truncate text-body" />
            <div className="truncate text-muted-foreground">
              Orders{' '}
              <span className="font-mono tabular-nums text-body">{c.usageCount}</span>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1 border-t pt-2">
            {renderActions(c)}
          </div>
        </li>
      ))}
    </ul>
  );
}

type ClientActionHandlers = {
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
};

/**
 * Labels, hints and the delete gate for one client — the single source for both
 * the table's menu and the phone card's buttons, so the two can never disagree.
 */
function actionRules(client: Client) {
  const deletable = canDelete(client);
  return {
    toggleLabel: client.active ? 'Deactivate' : 'Reactivate',
    toggleHint: client.active ? 'Hides it from the consignment form' : undefined,
    deletable,
    deleteHint: deletable
      ? undefined
      : `Used by ${client.usageCount} order(s) — deactivate instead`,
  };
}

/** The phone card's footer: the menu's items as visible buttons, under the same rules. */
function CardActions({
  client,
  onEdit,
  onToggleActive,
  onDelete,
}: { client: Client } & ClientActionHandlers) {
  const rules = actionRules(client);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={onEdit}>
        Edit
      </Button>
      <Button variant="ghost" size="sm" title={rules.toggleHint} onClick={onToggleActive}>
        {rules.toggleLabel}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Delete ${client.name}`}
        disabled={!rules.deletable}
        title={rules.deleteHint}
        onClick={onDelete}
      >
        <Icon name="trash" size={14} />
      </Button>
    </>
  );
}

/**
 * Module scope, not nested in the page: a component declared inside another
 * remounts on every parent render and the popover would slam shut.
 */
function RowActions({
  client,
  onEdit,
  onToggleActive,
  onDelete,
}: { client: Client } & ClientActionHandlers) {
  const [open, setOpen] = useState(false);
  const rules = actionRules(client);

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      align="right"
      width={220}
      trigger={
        <IconButton
          size="sm"
          title="Actions"
          active={open}
          aria-label={`Actions for ${client.name}`}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="text-xs">▾</span>
        </IconButton>
      }
    >
      <div className="py-1">
        <MenuItem
          label="Edit"
          onClick={() => {
            setOpen(false);
            onEdit();
          }}
        />
        <MenuItem
          label={rules.toggleLabel}
          hint={rules.toggleHint}
          onClick={() => {
            setOpen(false);
            onToggleActive();
          }}
        />
        <MenuItem
          label="Delete…"
          danger
          disabled={!rules.deletable}
          hint={rules.deleteHint}
          onClick={() => {
            setOpen(false);
            onDelete();
          }}
        />
      </div>
    </Popover>
  );
}

function MenuItem({
  label,
  onClick,
  danger,
  disabled,
  hint,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={hint}
      className={[
        'flex w-full flex-col items-start px-3 py-2 text-left text-[13px] transition-colors',
        disabled
          ? 'cursor-not-allowed opacity-50'
          : danger
            ? 'text-danger hover:bg-accent'
            : 'text-foreground hover:bg-accent',
      ].join(' ')}
    >
      <span>{label}</span>
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </button>
  );
}
