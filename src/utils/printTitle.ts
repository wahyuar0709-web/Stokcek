import type { PrintDocument, WarehouseDatabase } from '../types/inventory';

function sanitizeFileToken(raw: string): string {
  return raw
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '');
}

function formatCodeRange(codes: string[], unitSuffix: string): string {
  const clean = codes.map(sanitizeFileToken).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]}_${clean[1]}`;
  return `${clean[0]}-sd-${clean[clean.length - 1]}_${clean.length}-${unitSuffix}`;
}

/**
 * Build a clean, filename-safe document title so the browser's
 * "Save as PDF" dialog automatically suggests a name matching the printed code.
 */
export function buildPrintPdfTitle(
  doc: PrintDocument,
  db: Pick<WarehouseDatabase, 'items' | 'purchaseRequests'> | null
): string {
  const itemsById = new Map((db?.items ?? []).map((item) => [item.id, item]));
  const prsById = new Map((db?.purchaseRequests ?? []).map((pr) => [pr.id, pr]));

  switch (doc.kind) {
    case 'stock-card': {
      const prefix = doc.template === 'ledger' ? 'Kartu-Stok' : 'Kartu-Rak';
      const sku = sanitizeFileToken(itemsById.get(doc.itemId)?.sku ?? doc.itemId);
      return sku ? `${prefix}_${sku}` : prefix;
    }

    case 'stock-cards': {
      const prefix = doc.template === 'ledger' ? 'Kartu-Stok' : 'Kartu-Rak';
      const skus = doc.itemIds.map((id) => itemsById.get(id)?.sku ?? id);
      const range = formatCodeRange(skus, 'item');
      return range ? `${prefix}_${range}` : prefix;
    }

    case 'rack-lists': {
      const range = formatCodeRange(doc.locationCodes, 'rak');
      return range ? `Daftar-Rak_${range}` : 'Daftar-Rak';
    }

    case 'labels': {
      const skus = doc.itemIds.map((id) => itemsById.get(id)?.sku ?? id);
      const range = formatCodeRange(skus, 'item');
      return range ? `Label_${range}` : 'Label';
    }

    case 'rack-labels': {
      const range = formatCodeRange(doc.locationCodes, 'rak');
      return range ? `Label-Rak_${range}` : 'Label-Rak';
    }

    case 'purchase-requests': {
      const prNumbers = doc.prIds.map((id) => prsById.get(id)?.prNumber ?? id);
      const range = formatCodeRange(prNumbers, 'PR');
      return range ? `PR_${range}` : 'PR';
    }
  }
}
