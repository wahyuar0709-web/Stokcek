import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Printer, RotateCcw } from 'lucide-react';
import type {
  InventoryItem,
  PRPrintItemOverride,
  PRPrintMeta,
  PurchaseRequest,
} from '../../types/inventory';
import {
  buildDefaultPRItemFields,
  buildDefaultPRPrintMeta,
  formatPRDateSlash,
  PurchaseRequisitionSheet,
} from '../print/PurchaseRequisitionSheet';
import { Modal } from '../ui/Modal';

interface PRPrintPreviewModalProps {
  open: boolean;
  onClose: () => void;
  selectedPRs: PurchaseRequest[];
  allPurchaseRequests: PurchaseRequest[];
  items: InventoryItem[];
  defaultDepartment?: string;
  isAdmin: boolean;
  onConfirmPrint: (prIds: string[], meta: PRPrintMeta) => void;
}

export const PRPrintPreviewModal: React.FC<PRPrintPreviewModalProps> = ({
  open,
  onClose,
  selectedPRs,
  allPurchaseRequests,
  items,
  defaultDepartment,
  isAdmin,
  onConfirmPrint,
}) => {
  const [meta, setMeta] = useState<PRPrintMeta>(() =>
    buildDefaultPRPrintMeta(selectedPRs, items, allPurchaseRequests, defaultDepartment)
  );
  const [expandedEditor, setExpandedEditor] = useState(false);

  const itemsById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const selectedIdsKey = selectedPRs.map((p) => p.id).join('|');

  // Re-initialize default form fields whenever the modal opens or selected PRs change
  useEffect(() => {
    if (!open) return;
    setMeta(buildDefaultPRPrintMeta(selectedPRs, items, allPurchaseRequests, defaultDepartment));
    setExpandedEditor(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedIdsKey]);

  const handleResetDefaults = () => {
    setMeta(buildDefaultPRPrintMeta(selectedPRs, items, allPurchaseRequests, defaultDepartment));
  };

  const handleItemFieldChange = (
    pr: PurchaseRequest,
    idx: number,
    field: keyof PRPrintItemOverride,
    value: string
  ) => {
    const defaults = buildDefaultPRItemFields(
      pr,
      itemsById.get(pr.itemId),
      allPurchaseRequests,
      idx,
      meta.expectedDeliveryDate
    );
    setMeta((prev) => {
      const current = prev.itemOverrides?.[pr.id] ?? defaults;
      return {
        ...prev,
        itemOverrides: {
          ...prev.itemOverrides,
          [pr.id]: {
            ...current,
            [field]: value,
          },
        },
      };
    });
  };

  const handleExpectedDateChange = (value: string) => {
    setMeta((prev) => {
      const nextOverrides: Record<string, PRPrintItemOverride> = { ...prev.itemOverrides };
      selectedPRs.forEach((pr, idx) => {
        const prevDefault = buildDefaultPRItemFields(
          pr,
          itemsById.get(pr.itemId),
          allPurchaseRequests,
          idx,
          prev.expectedDeliveryDate
        );
        const currentRemarks = prev.itemOverrides?.[pr.id]?.remarks;
        // Only auto-refresh remarks if user hasn't heavily edited it
        if (currentRemarks === undefined || currentRemarks === prevDefault.remarks) {
          const nextDefault = buildDefaultPRItemFields(
            pr,
            itemsById.get(pr.itemId),
            allPurchaseRequests,
            idx,
            value
          );
          nextOverrides[pr.id] = {
            ...nextOverrides[pr.id],
            remarks: nextDefault.remarks,
          };
        }
      });
      return {
        ...prev,
        expectedDeliveryDate: value,
        itemOverrides: nextOverrides,
      };
    });
  };

  const handlePrint = () => {
    if (selectedPRs.length === 0) return;
    onConfirmPrint(
      selectedPRs.map((p) => p.id),
      {
        ...meta,
        showUnitPrice: isAdmin ? Boolean(meta.showUnitPrice) : false,
        preparedByDate: formatPRDateSlash(meta.requestDate),
      }
    );
    onClose();
  };

  const prTitleSummary =
    selectedPRs.length === 1
      ? `${selectedPRs[0].prNumber} · Form RDI-A-CG-01`
      : `${selectedPRs.length} Item PR · Form RDI-A-CG-01`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pratinjau & Cetak Purchase Requisition"
      subtitle={prTitleSummary}
      size="xl"
      footer={
        <div className="w-full flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2">
          <p className="text-[11px] text-[var(--color-text-muted)]">
            Format cetak otomatis: <strong className="text-[var(--color-text-secondary)]">A4 Landscape</strong> (pilih Simpan sebagai PDF jika ingin mengunduh file).
          </p>
          <div className="flex flex-col-reverse sm:flex-row gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[var(--color-border-strong)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={selectedPRs.length === 0}
              onClick={handlePrint}
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-[var(--color-on-primary)] hover:opacity-95 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" strokeWidth={1.75} />
              Cetak / Simpan PDF
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Form Metadata Controls */}
        <div className="rounded-xl border border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]/50 p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="pr-print-dept"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Department / 申请部门
              </label>
              <input
                id="pr-print-dept"
                type="text"
                value={meta.department}
                onChange={(e) => setMeta((prev) => ({ ...prev, department: e.target.value }))}
                placeholder="Warehouse & Production"
                className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="pr-print-date"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Request Date / 申请日期
              </label>
              <input
                id="pr-print-date"
                type="date"
                value={meta.requestDate}
                onChange={(e) =>
                  setMeta((prev) => ({
                    ...prev,
                    requestDate: e.target.value,
                    preparedByDate: formatPRDateSlash(e.target.value),
                  }))
                }
                className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="pr-print-urgent"
                className="block text-xs font-semibold text-[var(--color-text-secondary)]"
              >
                Target Tiba / Urgent (Opsional)
              </label>
              <input
                id="pr-print-urgent"
                type="text"
                value={meta.expectedDeliveryDate ?? ''}
                onChange={(e) => handleExpectedDateChange(e.target.value)}
                placeholder="Mis. 10/12/2026"
                className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              {isAdmin && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--color-text-primary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(meta.showUnitPrice)}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, showUnitPrice: e.target.checked }))
                    }
                    className="h-4 w-4 rounded accent-[var(--color-primary)]"
                  />
                  <span>Tampilkan Price/单价 (kosongkan untuk Purchasing)</span>
                </label>
              )}
              <button
                type="button"
                onClick={() => setExpandedEditor((v) => !v)}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                {expandedEditor ? (
                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                )}
                Edit Rincian Item &amp; Teks 中文
              </button>
            </div>

            <button
              type="button"
              onClick={handleResetDefaults}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface)] hover:text-[var(--color-text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
              Reset otomatis
            </button>
          </div>

          {expandedEditor && (
            <div className="space-y-3 pt-2 border-t border-[var(--color-border-default)]">
              {selectedPRs.map((pr, idx) => {
                const defaults = buildDefaultPRItemFields(
                  pr,
                  itemsById.get(pr.itemId),
                  allPurchaseRequests,
                  idx,
                  meta.expectedDeliveryDate
                );
                const ov = meta.itemOverrides?.[pr.id] ?? {};
                return (
                  <div
                    key={pr.id}
                    className="rounded-lg border border-[var(--color-border-default)] bg-[var(--color-bg-surface)] p-3 space-y-2.5"
                  >
                    <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                      #{idx + 1} · <span className="font-mono">{pr.prNumber}</span> — {pr.itemName}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor={`pr-ov-item-${pr.id}`}
                          className="block text-[11px] font-semibold text-[var(--color-text-secondary)]"
                        >
                          Item/品名
                        </label>
                        <textarea
                          id={`pr-ov-item-${pr.id}`}
                          rows={2}
                          value={ov.itemLabel ?? defaults.itemLabel}
                          onChange={(e) =>
                            handleItemFieldChange(pr, idx, 'itemLabel', e.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-base sm:text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`pr-ov-desc-${pr.id}`}
                          className="block text-[11px] font-semibold text-[var(--color-text-secondary)]"
                        >
                          Description/型号
                        </label>
                        <textarea
                          id={`pr-ov-desc-${pr.id}`}
                          rows={3}
                          value={ov.description ?? defaults.description}
                          onChange={(e) =>
                            handleItemFieldChange(pr, idx, 'description', e.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-base sm:text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`pr-ov-purpose-${pr.id}`}
                          className="block text-[11px] font-semibold text-[var(--color-text-secondary)]"
                        >
                          Purpose/用途 (mendukung ID &amp; 中文)
                        </label>
                        <textarea
                          id={`pr-ov-purpose-${pr.id}`}
                          rows={3}
                          value={ov.purpose ?? defaults.purpose}
                          onChange={(e) =>
                            handleItemFieldChange(pr, idx, 'purpose', e.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-base sm:text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`pr-ov-remarks-${pr.id}`}
                          className="block text-[11px] font-semibold text-[var(--color-text-secondary)]"
                        >
                          Remarks/备注 (stok &amp; PR terakhir)
                        </label>
                        <textarea
                          id={`pr-ov-remarks-${pr.id}`}
                          rows={3}
                          value={ov.remarks ?? defaults.remarks}
                          onChange={(e) =>
                            handleItemFieldChange(pr, idx, 'remarks', e.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-base sm:text-xs"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Landscape A4 Paper Preview */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-[var(--color-text-secondary)]">
            Pratinjau Dokumen (RDI-A-CG-01 · A4 Landscape)
          </p>
          <div className="overflow-x-auto rounded-xl border border-[var(--color-border-default)] bg-neutral-200/80 dark:bg-slate-900 p-2 sm:p-3">
            <div className="rounded shadow-md overflow-hidden bg-white mx-auto">
              <PurchaseRequisitionSheet
                purchaseRequests={selectedPRs}
                allPurchaseRequests={allPurchaseRequests}
                items={items}
                defaultDepartment={defaultDepartment}
                showCostAllowed={isAdmin}
                meta={meta}
                isPreview
              />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};
