/*
 * Who the job is for — the one customer control, shared by Quick quote, the
 * new-consignment form and the edit window.
 *
 * Every order and every quote belongs to a real customer: there is no walk-in.
 * A customer who is not on file yet is added here, in place, with
 * "+ New customer" and selected straight away, so the company keeps a record
 * of everyone it deals with.
 *
 * With fewer than two characters typed the list is the active customers from
 * the reference data the console already holds (alphabetical, first 50), so the
 * regular accounts stay one click away. From two characters it searches the
 * server instead, which takes a phone (any formatting), a name or a code in one
 * box — a phone caller is usually found by the number they are calling from.
 * "+ New customer" prefills the phone (or the name) from the search, so the
 * operator has already searched before creating anyone. The server refuses a
 * duplicate phone or name with a 409 whose message says who it belongs to.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Icon, Input } from '@/ui';
import { cn } from '@/lib/utils';
import { ApiError, api, type ClientSearchDto } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { REFERENCE_KEY, useClients } from '@/store/TasksProvider';
import { CLIENTS_KEY } from '@/store/ClientsProvider';

export interface PickedCustomer {
  id: string;
  name: string;
  /** Absent only on a value rebuilt before the reference list has the customer. */
  code?: string | null;
  /** A preselected value (an order, a saved quote) usually has no phone. */
  phone?: string | null;
}

export interface CustomerPickerProps {
  value: PickedCustomer | null;
  onChange(c: PickedCustomer): void;
  /** Marks the control as failing its required check. */
  invalid?: boolean;
  /** Read-only: shows the customer with no way to change it. */
  disabled?: boolean;
}

const SEARCH_DEBOUNCE_MS = 250;
/** The server's own minimum and maximum for `q`. */
const MIN_QUERY = 2;
const MAX_QUERY = 80;
/** How many customers the list shows before anything is searched. */
const BROWSE_LIMIT = 50;
/** A query with this many digits is a phone number, not a name. */
const PHONE_PREFILL_DIGITS = 7;

const digitsOf = (s: string): string => s.replace(/\D/g, '');

/** The server's message; for a 400, the first field message when there is one. */
function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const fe = (e.details as { fieldErrors?: Record<string, string[] | undefined> } | undefined)?.fieldErrors;
    const first = fe ? Object.values(fe).flat().find((m): m is string => !!m) : undefined;
    return first ?? e.message;
  }
  return e instanceof Error ? e.message : 'Could not add the customer.';
}

/** "Name (CODE) · phone", leaving out whatever the value does not carry. */
export function customerLabel(c: PickedCustomer): string {
  return `${c.name}${c.code ? ` (${c.code})` : ''}${c.phone ? ` · ${c.phone}` : ''}`;
}

export function CustomerPicker({ value, onChange, invalid = false, disabled = false }: CustomerPickerProps) {
  const [changing, setChanging] = useState(false);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [adding, setAdding] = useState<{ name: string; phone: string } | null>(null);
  const reference = useClients();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim().slice(0, MAX_QUERY)), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);

  // Locking the control also closes a search or a half-filled new customer.
  useEffect(() => {
    if (disabled) {
      setChanging(false);
      setAdding(null);
    }
  }, [disabled]);

  const searching = debounced.length >= MIN_QUERY;
  const search = useQuery({
    queryKey: ['client-search', debounced],
    queryFn: () => api.searchClients(debounced),
    enabled: searching && !disabled,
    staleTime: 30_000,
  });

  /** Before a search: the active customers already in the reference cache. */
  const browse = useMemo(
    () =>
      [...reference]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        .slice(0, BROWSE_LIMIT),
    [reference],
  );

  const pick = (c: PickedCustomer) => {
    onChange(c);
    setChanging(false);
    setAdding(null);
    setQ('');
    setDebounced('');
  };

  const openNew = () => {
    const text = q.trim();
    setAdding(digitsOf(text).length >= PHONE_PREFILL_DIGITS ? { name: '', phone: text } : { name: text, phone: '' });
  };

  if (disabled || (value && !changing)) {
    return (
      <div
        className={cn(
          'flex items-center justify-between gap-2 rounded-md border px-3 py-2',
          disabled && 'bg-muted/40',
          invalid && 'border-destructive',
        )}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <Icon name="user" size={15} />
          <span className={cn('truncate', !value && 'text-muted-foreground')} data-testid="picked-customer">
            {value ? customerLabel(value) : 'No customer'}
          </span>
        </span>
        {!disabled && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setChanging(true)}>
            Change
          </Button>
        )}
      </div>
    );
  }

  const results: ClientSearchDto[] = searching ? (search.data ?? []) : [];

  return (
    <div className="flex flex-col gap-2">
      <Input
        icon={<Icon name="search" size={15} />}
        placeholder="Search by phone, name or code"
        aria-label="Search customers"
        aria-invalid={invalid || undefined}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />

      <div
        role="group"
        aria-label="Customers"
        className={cn('flex max-h-64 flex-col overflow-auto rounded-md border', invalid && 'border-destructive')}
      >
        {!searching && (
          <>
            <p className="border-b px-3 py-1.5 text-xs text-muted-foreground">Type to search</p>
            {browse.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">No customers yet.</p>}
            {browse.map((c) => (
              <PickRow key={c.id} onClick={() => pick({ id: c.id, name: c.name, code: c.code, phone: null })}>
                <span className="min-w-0 truncate font-medium">{c.name}</span>
                <Badge>{c.code}</Badge>
              </PickRow>
            ))}
          </>
        )}
        {searching && search.isPending && <p className="px-3 py-2 text-sm text-muted-foreground">Searching…</p>}
        {searching && search.isError && (
          <p className="px-3 py-2 text-sm text-destructive">{errorText(search.error)}</p>
        )}
        {searching && search.isSuccess && results.length === 0 && (
          <p className="px-3 py-2 text-sm text-muted-foreground">No customer found.</p>
        )}
        {results.map((c) => (
          <PickRow key={c.id} onClick={() => pick({ id: c.id, name: c.name, code: c.code, phone: c.phone })}>
            <span className="min-w-0 truncate font-medium">{c.name}</span>
            <Badge>{c.code}</Badge>
            {c.phone && <span className="text-xs text-muted-foreground">{c.phone}</span>}
            {c.matchedBy === 'PHONE' && <Badge tone="info">phone match</Badge>}
          </PickRow>
        ))}
      </div>

      {adding ? (
        <NewCustomerForm initial={adding} onCancel={() => setAdding(null)} onCreated={pick} />
      ) : (
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={openNew}>
            + New customer
          </Button>
          {value && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function PickRow({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 border-b px-3 py-2 text-left text-sm transition-colors last:border-b-0 hover:bg-muted"
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------ quick-create */

function NewCustomerForm({
  initial,
  onCancel,
  onCreated,
}: {
  initial: { name: string; phone: string };
  onCancel: () => void;
  onCreated: (c: PickedCustomer) => void;
}) {
  const qc = useQueryClient();
  const { flash } = useToast();
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone);
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Never let the submit reach whatever form or dialog hosts the picker.
    e.stopPropagation();
    if (busy || !name.trim() || !phone.trim()) return;
    if (digitsOf(phone).length < PHONE_PREFILL_DIGITS) {
      setError('Enter a phone number with at least 7 digits');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const c = await api.quickCreateClient({
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || null,
        company: company.trim() || null,
      });
      void qc.invalidateQueries({ queryKey: REFERENCE_KEY });
      void qc.invalidateQueries({ queryKey: CLIENTS_KEY });
      void qc.invalidateQueries({ queryKey: ['client-search'] });
      flash(`Customer "${c.name}" added (${c.code}).`);
      onCreated({ id: c.id, name: c.name, code: c.code, phone: c.phone });
    } catch (err) {
      // The form stays filled so the operator can fix one field and retry.
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-2 rounded-md border p-3" onSubmit={submit} aria-label="New customer">
      <FormRow label="Name" required>
        <Input aria-label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </FormRow>
      <FormRow label="Phone" required>
        <Input
          aria-label="Phone"
          type="tel"
          value={phone}
          maxLength={40}
          onChange={(e) => setPhone(e.target.value)}
        />
      </FormRow>
      <FormRow label="Email">
        <Input aria-label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </FormRow>
      <FormRow label="Company">
        <Input aria-label="Company" value={company} maxLength={120} onChange={(e) => setCompany(e.target.value)} />
      </FormRow>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy || !name.trim() || !phone.trim()}>
          {busy ? 'Adding…' : 'Add customer'}
        </Button>
      </div>
    </form>
  );
}

function FormRow({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {required && (
          <span aria-hidden className="ml-0.5 text-destructive">
            *
          </span>
        )}
      </span>
      {children}
    </div>
  );
}
