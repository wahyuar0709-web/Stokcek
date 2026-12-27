import React from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { ExpiryStatus } from '../../domain/dates';
import type {
  CriticalityLevel,
  InventoryItem,
  PurchaseRequestStatus,
  StockCountStatus,
  TransactionType,
} from '../../types/inventory';
import {
  CRITICALITY_LABELS,
  OPNAME_STATUS_LABELS,
  PR_STATUS_LABELS,
  TX_TYPE_LABELS,
} from '../../types/inventory';

export function getItemStockState(
  item: Pick<InventoryItem, 'currentStock' | 'minStock' | 'reorderPoint'>
): 'out' | 'low' | 'safe' {
  if (item.currentStock <= 0) return 'out';
  if (item.currentStock <= item.reorderPoint) return 'low';
  return 'safe';
}

export const StockStatusLabel: React.FC<{
  item: Pick<InventoryItem, 'currentStock' | 'minStock' | 'reorderPoint'>;
}> = ({ item }) => {
  const state = getItemStockState(item);
  if (state === 'out') {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--color-danger)]">
        <XCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        Habis
      </span>
    );
  }
  if (state === 'low') {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--color-warning)]">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        Menipis
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--color-success)]">
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      Aman
    </span>
  );
};

export const CriticalityLabel: React.FC<{ level: CriticalityLevel }> = ({ level }) => {
  if (level === 'critical') {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[var(--color-danger)]">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        {CRITICALITY_LABELS[level]}
      </span>
    );
  }
  if (level === 'essential') {
    return (
      <span className="whitespace-nowrap text-xs font-medium text-[var(--color-warning)]">
        {CRITICALITY_LABELS[level]}
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap text-xs text-[var(--color-text-secondary)]">
      {CRITICALITY_LABELS[level]}
    </span>
  );
};

export const ExpiryLabel: React.FC<{
  status: ExpiryStatus;
  daysLeft: number | null;
}> = ({ status, daysLeft }) => {
  if (status === 'none') {
    return <span className="text-xs text-[var(--color-text-muted)]">Non-expired</span>;
  }
  if (status === 'expired') {
    return (
      <span
        data-testid="fefo-warning-badge"
        className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[var(--color-danger)]"
      >
        <Ban className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        {daysLeft === null ? 'Kedaluwarsa' : `Kedaluwarsa (${Math.abs(daysLeft)} hr)`}
      </span>
    );
  }
  if (status === 'critical') {
    return (
      <span
        data-testid="fefo-warning-badge"
        className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[var(--color-warning)]"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        Sisa {daysLeft} hr
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span
        data-testid="fefo-warning-badge"
        className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--color-warning)]"
      >
        <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        Sisa {daysLeft} hr
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--color-success)]">
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      Sisa {daysLeft} hr
    </span>
  );
};

export const TxTypeText: React.FC<{ type: TransactionType }> = ({ type }) => {
  const cls =
    type === 'IN'
      ? 'text-[var(--color-success)]'
      : type === 'OUT'
        ? 'text-[var(--color-danger)]'
        : type === 'ADJUST'
          ? 'text-[var(--color-warning)]'
          : 'text-[var(--color-info)]';
  return <span className={`whitespace-nowrap text-xs font-semibold ${cls}`}>{TX_TYPE_LABELS[type]}</span>;
};

export const PRStatusText: React.FC<{ status: PurchaseRequestStatus }> = ({ status }) => {
  const cls =
    status === 'received'
      ? 'text-[var(--color-success)]'
      : status === 'partial' || status === 'approved'
        ? 'text-[var(--color-info)]'
        : status === 'submitted'
          ? 'text-[var(--color-warning)]'
          : status === 'cancelled'
            ? 'text-[var(--color-danger)]'
            : 'text-[var(--color-text-secondary)]';
  return <span className={`whitespace-nowrap text-xs font-semibold ${cls}`}>{PR_STATUS_LABELS[status]}</span>;
};

export const OpnameStatusText: React.FC<{ status: StockCountStatus }> = ({ status }) => {
  const cls =
    status === 'completed'
      ? 'text-[var(--color-success)]'
      : status === 'in_progress'
        ? 'text-[var(--color-warning)]'
        : status === 'cancelled'
          ? 'text-[var(--color-danger)]'
          : 'text-[var(--color-text-secondary)]';
  return <span className={`whitespace-nowrap text-xs font-semibold ${cls}`}>{OPNAME_STATUS_LABELS[status]}</span>;
};
