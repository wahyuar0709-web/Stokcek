import type { AppRoute, TransactionType } from '../types/inventory';

const ROUTE_TO_PATH: Record<AppRoute, string> = {
  dashboard: '/dashboard',
  inventory: '/inventory',
  'rack-map': '/rack-map',
  transactions: '/transactions',
  opname: '/stock-opname',
  reorder: '/purchase-requests',
  'stock-card': '/stock-card',
  labels: '/barcodes',
  settings: '/settings',
};

const PATH_ALIASES: Record<string, AppRoute> = {
  '/': 'dashboard',
  '/dashboard': 'dashboard',
  '/beranda': 'dashboard',
  '/inventory': 'inventory',
  '/inventaris': 'inventory',
  '/stok': 'inventory',
  '/rack-map': 'rack-map',
  '/peta-rak': 'rack-map',
  '/map': 'rack-map',
  '/transactions': 'transactions',
  '/transaksi': 'transactions',
  '/stock-opname': 'opname',
  '/opname': 'opname',
  '/purchase-requests': 'reorder',
  '/reorder': 'reorder',
  '/pr': 'reorder',
  '/stock-card': 'stock-card',
  '/kartu-stok': 'stock-card',
  '/barcodes': 'labels',
  '/labels': 'labels',
  '/label': 'labels',
  '/settings': 'settings',
  '/pengaturan': 'settings',
};

const VALID_INV_PRESETS = new Set(['all', 'low', 'out', 'fefo']);
const VALID_TX_TYPES = new Set(['all', 'IN', 'OUT', 'TRANSFER', 'ADJUST']);

export interface ParsedAppUrl {
  route: AppRoute;
  search?: string;
  inventoryStatus?: 'all' | 'low' | 'out' | 'fefo';
  itemId?: string;
  locationCode?: string;
  txType?: 'all' | TransactionType;
  txPage?: number;
}

export function routeToPath(route: AppRoute): string {
  return ROUTE_TO_PATH[route];
}

export function parseAppUrl(hrefOrLocation?: { pathname: string; search: string }): ParsedAppUrl {
  const loc =
    hrefOrLocation ??
    (typeof window !== 'undefined'
      ? { pathname: window.location.pathname, search: window.location.search }
      : { pathname: '/dashboard', search: '' });

  const normalizedPath = loc.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  const route = PATH_ALIASES[normalizedPath] ?? 'dashboard';
  const params = new URLSearchParams(loc.search);

  const q = params.get('q')?.trim() || undefined;
  const statusRaw = params.get('status') ?? '';
  const inventoryStatus = VALID_INV_PRESETS.has(statusRaw)
    ? (statusRaw as 'all' | 'low' | 'out' | 'fefo')
    : undefined;
  const itemId = params.get('item')?.trim() || undefined;
  const locationCode = params.get('loc')?.trim().toUpperCase() || undefined;
  const txTypeRaw = params.get('txType') ?? '';
  const txType = VALID_TX_TYPES.has(txTypeRaw)
    ? (txTypeRaw as 'all' | TransactionType)
    : undefined;
  const pageNum = Number(params.get('txPage'));
  const txPage = Number.isInteger(pageNum) && pageNum > 0 ? pageNum : undefined;

  return { route, search: q, inventoryStatus, itemId, locationCode, txType, txPage };
}

export function buildAppUrl(state: {
  route: AppRoute;
  search?: string;
  inventoryStatus?: 'all' | 'low' | 'out' | 'fefo';
  itemId?: string;
  locationCode?: string;
  txType?: 'all' | TransactionType;
  txPage?: number;
}): string {
  const path = ROUTE_TO_PATH[state.route];
  const params = new URLSearchParams();

  if (state.route === 'inventory') {
    if (state.search?.trim()) params.set('q', state.search.trim());
    if (state.inventoryStatus && state.inventoryStatus !== 'all') {
      params.set('status', state.inventoryStatus);
    }
  } else if (state.route === 'transactions') {
    if (state.search?.trim()) params.set('q', state.search.trim());
    if (state.txType && state.txType !== 'all') params.set('txType', state.txType);
    if (state.txPage && state.txPage > 1) params.set('txPage', String(state.txPage));
  } else if (state.route === 'rack-map') {
    if (state.itemId) params.set('item', state.itemId);
    if (state.locationCode?.trim()) params.set('loc', state.locationCode.trim().toUpperCase());
  } else if ((state.route === 'stock-card' || state.route === 'labels') && state.itemId) {
    params.set('item', state.itemId);
  }

  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
