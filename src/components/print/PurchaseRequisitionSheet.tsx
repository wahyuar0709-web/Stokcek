import React from 'react';
import rayardLogoUrl from '../../assets/rayard-logo.png';
import { getTodayWIB, toISODateKeyWIB } from '../../domain/dates';
import { formatCurrencyIDR, formatQty } from '../../domain/qty';
import type {
  InventoryItem,
  PRPrintItemOverride,
  PRPrintMeta,
  PurchaseRequest,
} from '../../types/inventory';
import { CATEGORY_LABELS } from '../../types/inventory';

/**
 * Format YYYY-MM-DD (or ISO timestamp) into DD-MM-YY matching RDI-A-CG-01 Request Date.
 */
export function formatPRDateShort(dateStr: string | null | undefined): string {
  const iso = toISODateKeyWIB(dateStr) ?? getTodayWIB();
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}-${m}-${y.slice(-2)}`;
}

/**
 * Format YYYY-MM-DD (or ISO timestamp) into DD/MM/YYYY matching RDI-A-CG-01 signature Date.
 */
export function formatPRDateSlash(dateStr: string | null | undefined): string {
  const iso = toISODateKeyWIB(dateStr) ?? getTodayWIB();
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

/**
 * Find the most recent previous PR date (excluding the current PR) for the same item.
 */
export function findLastRequisitionDate(
  pr: PurchaseRequest,
  allPurchaseRequests: PurchaseRequest[]
): string | null {
  const currentTs = new Date(pr.createdAt).getTime();
  let latest: PurchaseRequest | null = null;
  let latestTs = -Infinity;

  for (const candidate of allPurchaseRequests) {
    if (candidate.id === pr.id) continue;
    if (candidate.itemId !== pr.itemId) continue;
    if (candidate.status === 'cancelled') continue;
    const ts = new Date(candidate.createdAt).getTime();
    if (Number.isNaN(ts)) continue;
    // Prefer requests earlier than (or equal to) the current PR if timestamps are valid
    if (!Number.isNaN(currentTs) && ts > currentTs) continue;
    if (ts > latestTs) {
      latestTs = ts;
      latest = candidate;
    }
  }

  return latest ? formatPRDateSlash(latest.createdAt) : null;
}

export function buildDefaultPRItemFields(
  pr: PurchaseRequest,
  item: InventoryItem | undefined,
  allPurchaseRequests: PurchaseRequest[],
  index: number,
  expectedDeliveryDate?: string
): Required<PRPrintItemOverride> {
  const descLines: string[] = [];
  descLines.push(pr.itemName);
  descLines.push(`SKU: ${pr.sku}`);
  if (item?.specification?.trim()) {
    descLines.push(`Spesifikasi: ${item.specification.trim()}`);
  }
  if (item?.category) {
    descLines.push(`Kategori: ${CATEGORY_LABELS[item.category]}`);
  }
  if (item?.machineRef?.trim()) {
    descLines.push(`Mesin / Ref: ${item.machineRef.trim()}`);
  }
  if (pr.supplierName?.trim()) {
    descLines.push(`Supplier: ${pr.supplierName.trim()}`);
  }
  if (item?.defaultLocationCode?.trim()) {
    descLines.push(`Lokasi Rak: ${item.defaultLocationCode.trim()}`);
  }

  const purposeLines: string[] = [];
  const trimmedNotes = pr.notes?.trim() ?? '';
  if (trimmedNotes) {
    purposeLines.push(trimmedNotes);
  }
  const currentStockBasis = item ? item.currentStock : pr.currentStockAtCreate;
  purposeLines.push(
    `Pengisian stok (No. ${pr.prNumber}): stok ${formatQty(currentStockBasis, pr.unit)}, ROP ${formatQty(pr.reorderPoint, pr.unit)}.`
  );
  if (item && item.maxStock > 0) {
    purposeLines.push(`Target stok maks: ${formatQty(item.maxStock, pr.unit)}.`);
  }

  const remarkLines: string[] = [`Remark No ${index + 1}:`];
  const liveStock = item ? item.currentStock : pr.currentStockAtCreate;
  remarkLines.push(`- Stok saat ini: ${formatQty(liveStock, pr.unit)}`);
  const lastPrDate = findLastRequisitionDate(pr, allPurchaseRequests);
  remarkLines.push(
    lastPrDate
      ? `- PR sebelumnya: ${lastPrDate}`
      : '- PR sebelumnya: Belum pernah'
  );
  if (expectedDeliveryDate?.trim()) {
    remarkLines.push(`- Target tiba (urgent): ${expectedDeliveryDate.trim()}`);
  }

  return {
    itemLabel: pr.itemName,
    description: descLines.join('\n'),
    purpose: purposeLines.join('\n'),
    remarks: remarkLines.join('\n'),
  };
}

export function buildDefaultPRPrintMeta(
  selectedPRs: PurchaseRequest[],
  items: InventoryItem[],
  allPurchaseRequests: PurchaseRequest[],
  defaultDepartment?: string
): PRPrintMeta {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const firstPrDate =
    selectedPRs.length === 1
      ? (toISODateKeyWIB(selectedPRs[0].createdAt) ?? getTodayWIB())
      : getTodayWIB();
  const overrides: Record<string, PRPrintItemOverride> = {};
  selectedPRs.forEach((pr, idx) => {
    overrides[pr.id] = buildDefaultPRItemFields(
      pr,
      itemsById.get(pr.itemId),
      allPurchaseRequests,
      idx
    );
  });

  return {
    department: defaultDepartment?.trim() || 'Warehouse & Production',
    requestDate: firstPrDate,
    preparedByDate: formatPRDateSlash(firstPrDate),
    expectedDeliveryDate: '',
    showUnitPrice: false,
    itemOverrides: overrides,
  };
}

/**
 * Official solid red oval Rayard wordmark matching PT Rayard Deli Indonesia branding.
 */
const RayardLogo: React.FC = () => (
  <img
    src={rayardLogoUrl}
    alt="Rayard"
    className="h-[26px] w-auto shrink-0 object-contain"
    style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
  />
);

export interface PurchaseRequisitionSheetProps {
  purchaseRequests: PurchaseRequest[];
  allPurchaseRequests: PurchaseRequest[];
  items: InventoryItem[];
  defaultDepartment?: string;
  showCostAllowed: boolean;
  meta?: PRPrintMeta;
  /** Preview mode scales gently on screen while keeping print output crisp A4 landscape. */
  isPreview?: boolean;
}

export const PurchaseRequisitionSheet: React.FC<PurchaseRequisitionSheetProps> = ({
  purchaseRequests,
  allPurchaseRequests,
  items,
  defaultDepartment,
  showCostAllowed,
  meta,
  isPreview = false,
}) => {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const department = meta?.department?.trim() || defaultDepartment?.trim() || 'Warehouse & Production';
  const requestDateISO =
    meta?.requestDate ||
    (purchaseRequests.length === 1
      ? (toISODateKeyWIB(purchaseRequests[0].createdAt) ?? getTodayWIB())
      : getTodayWIB());
  const requestDateDisplay = formatPRDateShort(requestDateISO);
  const preparedDateDisplay = meta?.preparedByDate?.trim() || formatPRDateSlash(requestDateISO);
  const showUnitPrice = Boolean(showCostAllowed && meta?.showUnitPrice);

  const exactColorStyle: React.CSSProperties = {
    WebkitPrintColorAdjust: 'exact',
    printColorAdjust: 'exact',
  };

  return (
    <div
      className={`bg-white text-black font-sans leading-snug ${
        isPreview ? 'p-4 min-w-[780px]' : 'w-full'
      }`}
      style={{
        fontFamily:
          '"Plus Jakarta Sans", "Inter", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
        color: '#000000',
        backgroundColor: '#ffffff',
      }}
    >
      {/* Top Header: Rayard Logo + Centered Bilingual Title */}
      <div className="relative flex items-center justify-center pt-1 pb-2">
        <div className="absolute left-2 top-0.5">
          <RayardLogo />
        </div>
        <h1 className="text-[14px] font-bold tracking-wide text-black text-center">
          PURCHASE REQUISITION / 请购单
        </h1>
      </div>

      {/* Form Code Row */}
      <div className="flex justify-end pr-1 pb-1">
        <span className="text-[10px] font-bold tracking-wide text-black">RDI-A-CG-01</span>
      </div>

      {/* Department & Request Date Meta Row */}
      <div className="grid grid-cols-12 items-center pb-1.5 text-[10px] text-black">
        <div className="col-span-2 leading-tight">
          <div className="flex justify-between pr-2">
            <span>Department</span>
            <span>:</span>
          </div>
          <div className="flex justify-between pr-2">
            <span>申请部门</span>
            <span>:</span>
          </div>
        </div>
        <div className="col-span-6 text-center text-[12px] font-bold text-black px-2">
          {department}
        </div>
        <div className="col-span-2 leading-tight pl-2">
          <div className="flex justify-between pr-1">
            <span>Request Date</span>
            <span>:</span>
          </div>
          <div className="flex justify-between pr-1">
            <span>申请日期</span>
            <span>:</span>
          </div>
        </div>
        <div className="col-span-2 text-right pr-1 text-[10.5px] font-semibold tabular-nums text-black">
          {requestDateDisplay}
        </div>
      </div>

      {/* Main 8-Column Table (RDI-A-CG-01) */}
      <table className="w-full border-collapse table-fixed border border-black text-[9.5px] text-black">
        <colgroup>
          <col style={{ width: '4%' }} />
          <col style={{ width: '13.5%' }} />
          <col style={{ width: '24%' }} />
          <col style={{ width: '6.5%' }} />
          <col style={{ width: '5.5%' }} />
          <col style={{ width: '9.5%' }} />
          <col style={{ width: '21%' }} />
          <col style={{ width: '16%' }} />
        </colgroup>
        <thead>
          <tr style={{ backgroundColor: '#d9d9d9', ...exactColorStyle }}>
            <th className="border border-black px-1 py-1 text-center font-bold">No</th>
            <th className="border border-black px-1.5 py-1 text-center font-bold">Item/品名</th>
            <th className="border border-black px-1.5 py-1 text-center font-bold">Description/型号</th>
            <th className="border border-black px-1 py-1 text-center font-bold">Unit/单位</th>
            <th className="border border-black px-1 py-1 text-center font-bold">Qty/数量</th>
            <th className="border border-black px-1 py-1 text-center font-bold">Price/单价</th>
            <th className="border border-black px-1.5 py-1 text-center font-bold">Purpose/用途</th>
            <th className="border border-black px-1.5 py-1 text-center font-bold">Remarks/备注</th>
          </tr>
        </thead>
        <tbody>
          {purchaseRequests.map((pr, idx) => {
            const item = itemsById.get(pr.itemId);
            const defaults = buildDefaultPRItemFields(
              pr,
              item,
              allPurchaseRequests,
              idx,
              meta?.expectedDeliveryDate
            );
            const override = meta?.itemOverrides?.[pr.id];
            const itemLabel = override?.itemLabel ?? defaults.itemLabel;
            const description = override?.description ?? defaults.description;
            const purpose = override?.purpose ?? defaults.purpose;
            const remarks = override?.remarks ?? defaults.remarks;

            const unitPrice =
              showUnitPrice && pr.requestedQty > 0 && pr.estimatedCost > 0
                ? pr.estimatedCost / pr.requestedQty
                : null;

            return (
              <tr key={pr.id} className="print-avoid-break">
                <td className="border border-black px-1 py-2 text-center align-middle tabular-nums">
                  {idx + 1}
                </td>
                <td className="border border-black px-1.5 py-2 text-center align-middle whitespace-pre-wrap break-words font-medium">
                  {itemLabel}
                </td>
                <td className="border border-black px-1.5 py-2 text-left align-middle whitespace-pre-wrap break-words leading-[1.32]">
                  {description}
                </td>
                <td className="border border-black px-1 py-2 text-center align-middle break-words">
                  {pr.unit}
                </td>
                <td className="border border-black px-1 py-2 text-center align-middle tabular-nums font-medium">
                  {formatQty(pr.requestedQty)}
                </td>
                <td className="border border-black px-1 py-2 text-right align-middle tabular-nums">
                  {unitPrice !== null ? formatCurrencyIDR(unitPrice) : ''}
                </td>
                <td className="border border-black px-1.5 py-2 text-left align-top whitespace-pre-wrap break-words leading-[1.32]">
                  {purpose}
                </td>
                <td className="border border-black px-1.5 py-2 text-left align-top whitespace-pre-wrap break-words leading-[1.32]">
                  {remarks}
                </td>
              </tr>
            );
          })}
          {purchaseRequests.length === 0 && (
            <tr>
              <td colSpan={8} className="border border-black px-2 py-8 text-center text-neutral-600">
                Tidak ada item PR yang dipilih untuk dicetak.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Approval / Signature Block (3 department groups, 5 signature slots) */}
      <div className="print-avoid-break mt-3">
        <table className="w-full border-collapse table-fixed border border-black text-[9.5px] text-black">
          <colgroup>
            <col style={{ width: '20%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '17.5%' }} />
            <col style={{ width: '17.5%' }} />
            <col style={{ width: '25%' }} />
          </colgroup>
          <thead>
            <tr style={{ backgroundColor: '#d9d9d9', ...exactColorStyle }}>
              <th colSpan={2} className="border border-black px-2 py-0.5 text-center font-bold">
                Demand department
              </th>
              <th colSpan={2} className="border border-black px-2 py-0.5 text-center font-bold">
                Purchasing department
              </th>
              <th className="border border-black px-2 py-0.5 text-center font-bold">
                General manager
              </th>
            </tr>
            <tr className="bg-white">
              <td className="px-2 py-0.5 text-center border-b border-black">Prepare By</td>
              <td className="px-2 py-0.5 text-center border-b border-r border-black">Approved By</td>
              <td className="px-2 py-0.5 text-center border-b border-black">Received By</td>
              <td className="px-2 py-0.5 text-center border-b border-r border-black">Reviewed By</td>
              <td className="px-2 py-0.5 text-center border-b border-black">Approved By</td>
            </tr>
          </thead>
          <tbody>
            <tr className="h-[54px]">
              <td colSpan={2} className="border-r border-black" />
              <td colSpan={2} className="border-r border-black" />
              <td />
            </tr>
            <tr className="text-[9px]">
              <td className="border-t border-black px-1.5 py-0.5 whitespace-nowrap">
                Date : <span className="tabular-nums">{preparedDateDisplay}</span>
              </td>
              <td className="border-t border-r border-black px-1.5 py-0.5 whitespace-nowrap">
                Date :
              </td>
              <td className="border-t border-black px-1.5 py-0.5 whitespace-nowrap">
                Date :
              </td>
              <td className="border-t border-r border-black px-1.5 py-0.5 whitespace-nowrap">
                Date :
              </td>
              <td className="border-t border-black px-1.5 py-0.5 whitespace-nowrap">
                Date :
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Exact Bilingual Footnotes (*Remarks备注：) */}
      <div className="print-avoid-break mt-2 text-black">
        <p className="text-[9.5px] font-bold mb-1 pl-8">*Remarks备注：</p>
        <ol className="space-y-0.5 text-[8.5px] leading-[1.35] pl-0 list-none">
          <li>
            1. The procurement of regular goods will be completed within 3-10 working days;/常规货物的请购将在3-10个工作日完成；
          </li>
          <li>
            2. For urgent goods, please fill in the expected delivery date in the remarks column;/加急货物请将期望交期填写在备注栏中；
          </li>
          <li>
            3. Please indicate the application quantity in the purpose;/请在用途中说明申购数量的依据；
          </li>
          <li>
            4. Please fill in the remarks column with the current inventory and the last requisition time (if it has been purchased before)./请在备注栏中填写目前的库存和上一次的请购时间（如果之前请购过）
          </li>
        </ol>
      </div>
    </div>
  );
};
