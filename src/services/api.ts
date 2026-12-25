import type {
  AuthUser,
  MediaAttachment,
  PurchaseRequestStatus,
  UserRole,
  WarehouseDatabase,
  WarehouseLocation,
  WarehouseSettings,
} from '../types/inventory';

// Session token lives strictly in JS memory (never written to localStorage/sessionStorage)
let sessionToken: string | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export class ApiError extends Error {
  status: number;
  isNetwork: boolean;

  constructor(message: string, status: number, isNetwork = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetwork = isNetwork;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError(
      'Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda.',
      0,
      true
    );
  }

  if (!res.ok) {
    let message = `Permintaan gagal (${res.status}).`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // Ignore invalid JSON body
    }
    const isTransientGateway =
      res.status === 502 || res.status === 503 || res.status === 504;
    throw new ApiError(message, res.status, isTransientGateway);
  }

  return (await res.json()) as T;
}

export const api = {
  authStatus: () =>
    request<{ needsSetup: boolean; hasEnvAdmin: boolean; allowDemoReset?: boolean }>(
      '/api/auth/status'
    ),

  setupAdmin: async (payload: { username: string; displayName: string; password: string }) => {
    const data = await request<{ token: string; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSessionToken(data.token);
    return data.user;
  },

  login: async (payload: { username: string; password: string }) => {
    const data = await request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSessionToken(data.token);
    return data.user;
  },

  logout: async () => {
    try {
      await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setSessionToken(null);
    }
  },

  me: () => request<{ user: AuthUser }>('/api/auth/me'),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Users (Admin)
  listUsers: () => request<{ users: AuthUser[] }>('/api/users'),

  createUser: (payload: {
    username: string;
    displayName: string;
    role: UserRole;
    password: string;
  }) =>
    request<{ user: AuthUser }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    id: string,
    payload: { displayName?: string; role?: UserRole; isActive?: boolean }
  ) =>
    request<{ user: AuthUser }>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  resetUserPassword: (id: string, newPassword: string) =>
    request<{ ok: boolean }>(`/api/users/${encodeURIComponent(id)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    }),

  // Warehouse State
  getState: () => request<{ db: WarehouseDatabase }>('/api/state'),

  updateSettings: (patch: Partial<WarehouseSettings>) =>
    request<{ db: WarehouseDatabase }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  saveLocation: (
    loc: Omit<WarehouseLocation, 'code'> & { code: string; originalCode?: string }
  ) =>
    request<{ db: WarehouseDatabase }>('/api/locations', {
      method: 'POST',
      body: JSON.stringify(loc),
    }),

  deleteLocation: (code: string) =>
    request<{ db: WarehouseDatabase }>(`/api/locations/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    }),

  saveItem: (payload: Record<string, unknown>) =>
    request<{ db: WarehouseDatabase; itemId: string; sku: string }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setItemActive: (id: string, isActive: boolean) =>
    request<{ db: WarehouseDatabase }>(`/api/items/${encodeURIComponent(id)}/active`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),

  receiveStock: (payload: Record<string, unknown>) =>
    request<{ db: WarehouseDatabase; txId: string; duplicate: boolean }>('/api/tx/receive', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  issueStock: (payload: Record<string, unknown>) =>
    request<{ db: WarehouseDatabase; count: number; duplicate: boolean }>('/api/tx/issue', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  transferStock: (payload: Record<string, unknown>) =>
    request<{ db: WarehouseDatabase; txId: string }>('/api/tx/transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleQuarantine: (payload: {
    posId: string;
    target: 'active' | 'quarantine';
    reason: string;
  }) =>
    request<{ db: WarehouseDatabase }>('/api/tx/quarantine', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createOpname: (payload: {
    title: string;
    scopeType: 'all' | 'zone' | 'category' | 'critical';
    scopeValue: string;
  }) =>
    request<{ db: WarehouseDatabase; sessionId: string; sessionCode: string }>('/api/opname', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateOpnameEntry: (
    sessionId: string,
    entryId: string,
    physicalQty: number | null,
    reason: string
  ) =>
    request<{ db: WarehouseDatabase }>(
      `/api/opname/${encodeURIComponent(sessionId)}/entry/${encodeURIComponent(entryId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ physicalQty, reason }),
      }
    ),

  postOpname: (sessionId: string) =>
    request<{ db: WarehouseDatabase; adjustedCount: number; conflictCount: number }>(
      `/api/opname/${encodeURIComponent(sessionId)}/post`,
      { method: 'POST' }
    ),

  cancelOpname: (sessionId: string) =>
    request<{ db: WarehouseDatabase }>(`/api/opname/${encodeURIComponent(sessionId)}/cancel`, {
      method: 'POST',
    }),

  createPR: (payload: {
    itemId: string;
    requestedQty: number;
    notes: string;
    supplierName?: string;
  }) =>
    request<{ db: WarehouseDatabase; prNumber: string }>('/api/prs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePRStatus: (id: string, nextStatus: PurchaseRequestStatus) =>
    request<{ db: WarehouseDatabase }>(`/api/prs/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ nextStatus }),
    }),

  // Media
  uploadMedia: (entityType: 'item' | 'receipt', entityId: string, blob: Blob, mimeType: string) =>
    request<{ media: MediaAttachment }>(
      `/api/media?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': mimeType },
        body: blob,
      }
    ),

  fetchMediaBlob: async (id: string): Promise<Blob> => {
    const headers = new Headers();
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    let res: Response;
    try {
      res = await fetch(`/api/media/${encodeURIComponent(id)}`, {
        headers,
        credentials: 'same-origin',
      });
    } catch {
      throw new ApiError(
        'Tidak dapat terhubung ke server saat memuat foto.',
        0,
        true
      );
    }
    if (!res.ok) {
      throw new ApiError('Gagal memuat foto.', res.status, false);
    }
    return res.blob();
  },

  deleteMedia: (id: string) =>
    request<{ ok: boolean }>(`/api/media/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Backup (Admin)
  exportBackup: async (): Promise<string> => {
    const headers = new Headers();
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    let res: Response;
    try {
      res = await fetch('/api/backup/export', {
        headers,
        credentials: 'same-origin',
      });
    } catch {
      throw new ApiError(
        'Tidak dapat terhubung ke server saat mengunduh backup JSON.',
        0,
        true
      );
    }
    if (!res.ok) {
      throw new ApiError('Gagal mengunduh backup JSON.', res.status, false);
    }
    return res.text();
  },

  importBackup: (raw: string) =>
    request<{ db: WarehouseDatabase }>('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify({ raw }),
    }),

  resetSeed: () =>
    request<{ db: WarehouseDatabase }>('/api/backup/reset-seed', {
      method: 'POST',
    }),
};
