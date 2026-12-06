import { useEffect, useState } from 'react';
import { Button, Input, Modal } from '@/ui';
import type { BillToOverrideDto } from '@/lib/api';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Form = Record<keyof BillToOverrideDto, string>;

const EMPTY: Form = { name: '', line1: '', line2: '', city: '', province: '', postcode: '', email: '' };

function formOf(o: BillToOverrideDto | null): Form {
  if (!o) return EMPTY;
  return {
    name: o.name,
    line1: o.line1 ?? '',
    line2: o.line2 ?? '',
    city: o.city ?? '',
    province: o.province ?? '',
    postcode: o.postcode ?? '',
    email: o.email ?? '',
  };
}

const orNull = (v: string) => v.trim() || null;

/**
 * Who this one invoice is addressed to — a cash sale, or "bill head office this
 * time". The customer's saved details are untouched; clearing the override
 * puts them back on the invoice. Only the name is required.
 */
export function BillToModal({
  open,
  customerName,
  override,
  busy,
  onClose,
  onSave,
}: {
  open: boolean;
  customerName: string;
  override: BillToOverrideDto | null;
  busy: boolean;
  onClose: () => void;
  /** null = go back to the customer's saved details. */
  onSave: (billTo: BillToOverrideDto | null) => void;
}) {
  const [f, setF] = useState<Form>(() => formOf(override));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setF(formOf(override));
      setError(null);
    }
  }, [open, override]);

  const field = (key: keyof Form) => ({
    value: f[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [key]: e.target.value })),
  });

  const save = () => {
    if (!f.name.trim()) return setError('Name is required');
    if (f.email.trim() && !EMAIL_RE.test(f.email.trim())) return setError('Enter a valid email address');
    onSave({
      name: f.name.trim(),
      line1: orNull(f.line1),
      line2: orNull(f.line2),
      city: orNull(f.city),
      province: orNull(f.province),
      postcode: orNull(f.postcode),
      email: orNull(f.email)?.toLowerCase() ?? null,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={520}
      title="Override Bill To (this invoice only)"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span>
            {override && (
              <Button variant="utility" disabled={busy} onClick={() => onSave(null)}>
                Use {customerName}’s details
              </Button>
            )}
          </span>
          <span className="flex items-center gap-2">
            <Button variant="utility" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} disabled={busy}>
              Save
            </Button>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-[11px]">
        <p className="text-muted-foreground">
          Prints on this invoice and its PDF instead of {customerName}’s saved details. The customer
          record is not changed.
        </p>
        <Row label="Name" required>
          <Input placeholder="Who is paying" {...field('name')} />
        </Row>
        <Row label="Address 1">
          <Input placeholder="Street address" {...field('line1')} />
        </Row>
        <Row label="Address 2">
          <Input placeholder="Unit, suite, building" {...field('line2')} />
        </Row>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_90px_110px]">
          <Row label="City">
            <Input placeholder="Toronto" {...field('city')} />
          </Row>
          <Row label="Province">
            <Input placeholder="ON" {...field('province')} />
          </Row>
          <Row label="Postcode">
            <Input placeholder="M5H 1A1" {...field('postcode')} />
          </Row>
        </div>
        <Row label="Email" hint="Optional. Pre-fills To when the invoice is sent; Cc stays the customer’s.">
          <Input placeholder="billing@payer.com" {...field('email')} />
        </Row>
        {error && (
          <p role="alert" className="text-[11px] text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

function Row({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
        {label}
        {required && <span className="ml-0.5 text-danger">*</span>}
      </span>
      {children}
      {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
    </label>
  );
}
