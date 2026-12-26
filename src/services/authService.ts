import type { AuthUser, UserRole } from '../types/inventory';
import {
  getSupabaseClient,
  isSupabaseConfigured,
  normalizeUsername,
  usernameToEmail,
  validatePassword,
  validateUsername,
} from './supabase';

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'rate_limited'
  | 'disabled'
  | 'network'
  | 'timeout'
  | 'server'
  | 'validation'
  | 'forbidden'
  | 'unknown';

export class AuthServiceError extends Error {
  status: number;
  isNetwork: boolean;
  code: AuthErrorCode;

  constructor(
    message: string,
    status = 400,
    isNetwork = false,
    code: AuthErrorCode = isNetwork ? 'network' : status === 403 ? 'forbidden' : status >= 500 ? 'server' : 'unknown'
  ) {
    super(message);
    this.name = 'AuthServiceError';
    this.status = status;
    this.isNetwork = isNetwork;
    this.code = code;
  }
}

const AUTH_REQUEST_TIMEOUT_MS = 10_000;

async function withAuthTimeout<T>(
  promise: Promise<T>,
  timeoutMessage: string,
  timeoutMs = AUTH_REQUEST_TIMEOUT_MS
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new AuthServiceError(timeoutMessage, 504, true, 'timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } catch (err) {
    if (err instanceof AuthServiceError) throw err;
    if (isLikelyNetworkError(err)) {
      throw new AuthServiceError(
        'Tidak dapat terhubung ke server Supabase. Periksa koneksi jaringan Anda.',
        0,
        true,
        'network'
      );
    }
    throw err;
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

interface ProfileRow {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

function mapProfile(row: ProfileRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; status?: number };
  if (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504) {
    return true;
  }
  const msg = String(e.message ?? '');
  return (
    e.name === 'AuthRetryableFetchError' ||
    e.name === 'AbortError' ||
    e.name === 'TimeoutError' ||
    /failed to fetch|network|fetch failed|load failed|timeout|abort|err_failed|cancel(?:ed|led)|econnreset|etimedout|connection reset|offline/i.test(
      msg
    )
  );
}

async function parseFunctionError(err: unknown, fallback: string): Promise<AuthServiceError> {
  if (isLikelyNetworkError(err)) {
    return new AuthServiceError(
      'Tidak dapat terhubung ke server Supabase. Periksa koneksi jaringan Anda.',
      0,
      true
    );
  }
  if (err && typeof err === 'object') {
    const fnErr = err as { message?: string; context?: Response };
    if (fnErr.context instanceof Response) {
      const status = fnErr.context.status;
      try {
        const body = (await fnErr.context.clone().json()) as { error?: string };
        if (body?.error) {
          return new AuthServiceError(body.error, status, status >= 502 && status <= 504);
        }
      } catch {
        // Ignore non-JSON error body
      }
      return new AuthServiceError(fnErr.message || fallback, status, status >= 502 && status <= 504);
    }
    if (fnErr.message) {
      return new AuthServiceError(fnErr.message, 400, false);
    }
  }
  return new AuthServiceError(fallback, 400, false);
}

async function fetchProfileById(userId: string): Promise<AuthUser> {
  const supabase = getSupabaseClient();
  const { data, error } = await withAuthTimeout(
    Promise.resolve(
      supabase
        .from('profiles')
        .select('id, username, display_name, role, is_active, created_at, updated_at')
        .eq('id', userId)
        .single()
    ),
    'Memuat profil akun melewati batas waktu. Periksa koneksi jaringan lalu coba lagi.'
  );

  if (error) {
    if (isLikelyNetworkError(error)) {
      throw new AuthServiceError(
        'Tidak dapat terhubung ke server Supabase untuk memuat profil.',
        0,
        true,
        'network'
      );
    }
    throw new AuthServiceError(
      'Profil akun tidak ditemukan. Hubungi Admin untuk memastikan profil terdaftar.',
      403,
      false,
      'forbidden'
    );
  }

  const profile = mapProfile(data as ProfileRow);
  if (!profile.isActive) {
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore sign-out cleanup error
    }
    throw new AuthServiceError(
      'Akun Anda sedang dinonaktifkan. Hubungi Admin gudang.',
      403,
      false,
      'disabled'
    );
  }
  return profile;
}

export const authService = {
  isConfigured: isSupabaseConfigured,

  async getSessionUser(): Promise<AuthUser | null> {
    if (!isSupabaseConfigured()) return null;
    const supabase = getSupabaseClient();
    const { data, error } = await withAuthTimeout(
      supabase.auth.getSession(),
      'Pemeriksaan sesi lokal melewati batas waktu. Silakan coba lagi.'
    );
    if (error) {
      if (isLikelyNetworkError(error)) {
        throw new AuthServiceError(
          'Tidak dapat memverifikasi sesi karena gangguan jaringan.',
          0,
          true,
          'network'
        );
      }
      return null;
    }
    const sessionUser = data.session?.user;
    if (!sessionUser) return null;

    // Validate live session against Supabase Auth server when online
    const { data: verified, error: verifyErr } = await withAuthTimeout(
      supabase.auth.getUser(),
      'Validasi sesi ke server melewati batas waktu. Periksa koneksi jaringan lalu coba lagi.'
    );
    if (verifyErr) {
      if (isLikelyNetworkError(verifyErr)) {
        throw new AuthServiceError(
          'Tidak dapat terhubung ke server Supabase untuk memvalidasi sesi.',
          0,
          true,
          'network'
        );
      }
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Ignore cleanup failure
      }
      throw new AuthServiceError(
        'Sesi login telah berakhir. Silakan masuk kembali.',
        401,
        false,
        'invalid_credentials'
      );
    }
    if (!verified.user) return null;
    return fetchProfileById(verified.user.id);
  },

  async signInWithUsername(rawUsername: string, password: string): Promise<AuthUser> {
    const username = normalizeUsername(rawUsername);
    if (!username || !password) {
      throw new AuthServiceError('Username dan password wajib diisi.', 400, false);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new AuthServiceError(
        'Anda sedang offline. Hubungkan ke jaringan lalu coba lagi.',
        0,
        true
      );
    }
    const supabase = getSupabaseClient();
    const email = usernameToEmail(username);
    const result = await withAuthTimeout(
      supabase.auth.signInWithPassword({ email, password }),
      'Permintaan login melewati batas waktu. Periksa koneksi jaringan lalu coba lagi.'
    );
    const { data, error } = result;
    if (error) {
      if (isLikelyNetworkError(error)) {
        throw new AuthServiceError(
          'Tidak dapat terhubung ke server Supabase. Periksa koneksi jaringan Anda.',
          0,
          true,
          'network'
        );
      }
      const rawMsg = error.message.toLowerCase();
      if (rawMsg.includes('banned') || rawMsg.includes('disabled')) {
        throw new AuthServiceError(
          'Akun Anda sedang dinonaktifkan. Hubungi Admin gudang.',
          403,
          false,
          'disabled'
        );
      }
      if (rawMsg.includes('rate limit') || rawMsg.includes('too many')) {
        throw new AuthServiceError(
          'Terlalu banyak percobaan login. Tunggu beberapa saat lalu coba lagi.',
          429,
          false,
          'rate_limited'
        );
      }
      // Expected auth outcome: keep message generic without leaking account existence
      throw new AuthServiceError(
        'Email/username atau password tidak sesuai.',
        401,
        false,
        'invalid_credentials'
      );
    }
    if (!data.user) {
      throw new AuthServiceError(
        'Gagal masuk ke akun. Silakan coba lagi.',
        401,
        false,
        'invalid_credentials'
      );
    }
    return fetchProfileById(data.user.id);
  },

  async signOut(): Promise<void> {
    if (!isSupabaseConfigured()) return;
    const supabase = getSupabaseClient();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      // Clear local session token immediately while signaling caller to set logoutPending
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Ignore
      }
      throw new AuthServiceError('Sedang offline — logout akan diselesaikan saat online.', 0, true);
    }
    const { error } = await supabase.auth.signOut();
    if (error) {
      if (isLikelyNetworkError(error)) {
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch {
          // Ignore
        }
        throw new AuthServiceError(
          'Koneksi terputus saat logout. Logout akan dilanjutkan saat kembali online.',
          0,
          true
        );
      }
      throw new AuthServiceError(error.message || 'Gagal keluar dari sesi.', 400, false);
    }
  },

  async changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
    const pErr = validatePassword(newPassword);
    if (pErr) throw new AuthServiceError(pErr, 400, false);
    if (!currentPassword) {
      throw new AuthServiceError('Password saat ini wajib diisi.', 400, false);
    }
    const supabase = getSupabaseClient();
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user?.email) {
      if (isLikelyNetworkError(userErr)) {
        throw new AuthServiceError(
          'Tidak dapat terhubung ke server Supabase. Coba lagi saat online.',
          0,
          true
        );
      }
      throw new AuthServiceError('Sesi login tidak valid. Silakan masuk kembali.', 401, false);
    }

    // Re-verify current password before applying the new one
    const { error: verifyErr } = await supabase.auth.signInWithPassword({
      email: userData.user.email,
      password: currentPassword,
    });
    if (verifyErr) {
      if (isLikelyNetworkError(verifyErr)) {
        throw new AuthServiceError(
          'Tidak dapat memverifikasi password saat ini karena gangguan jaringan.',
          0,
          true
        );
      }
      throw new AuthServiceError('Password saat ini tidak sesuai.', 400, false);
    }

    const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
    if (updateErr) {
      if (isLikelyNetworkError(updateErr)) {
        throw new AuthServiceError(
          'Gagal memperbarui password karena gangguan jaringan.',
          0,
          true
        );
      }
      throw new AuthServiceError(
        updateErr.message || 'Gagal memperbarui password akun.',
        400,
        false
      );
    }
  },

  // Admin: read profiles directly (enforced by RLS read_profiles policy)
  async listUsers(): Promise<AuthUser[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, display_name, role, is_active, created_at, updated_at')
      .order('created_at', { ascending: true });

    if (error) {
      if (isLikelyNetworkError(error)) {
        throw new AuthServiceError(
          'Tidak dapat memuat daftar pengguna karena gangguan jaringan.',
          0,
          true
        );
      }
      throw new AuthServiceError(
        'Akses ditolak atau gagal memuat daftar pengguna.',
        error.code === '42501' ? 403 : 400,
        false
      );
    }
    return ((data ?? []) as ProfileRow[]).map(mapProfile);
  },

  // Admin: mutations strictly go through Edge Function admin-users
  async createUser(payload: {
    username: string;
    displayName: string;
    role: UserRole;
    password: string;
  }): Promise<AuthUser> {
    const uErr = validateUsername(payload.username);
    if (uErr) throw new AuthServiceError(uErr, 400, false);
    const pErr = validatePassword(payload.password);
    if (pErr) throw new AuthServiceError(pErr, 400, false);
    const displayName = payload.displayName.trim();
    if (!displayName) {
      throw new AuthServiceError('Nama tampilan wajib diisi.', 400, false);
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke<{ user: ProfileRow }>('admin-users', {
      body: {
        action: 'create',
        username: normalizeUsername(payload.username),
        displayName,
        role: payload.role,
        password: payload.password,
      },
    });
    if (error) {
      throw await parseFunctionError(error, 'Gagal membuat akun pengguna.');
    }
    if (!data?.user) {
      throw new AuthServiceError('Respons server tidak lengkap saat membuat akun.', 500, false);
    }
    return mapProfile(data.user);
  },

  async updateUser(
    id: string,
    payload: { displayName?: string; role?: UserRole; isActive?: boolean }
  ): Promise<AuthUser> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke<{ user: ProfileRow }>('admin-users', {
      body: {
        action: 'update',
        id,
        ...payload,
      },
    });
    if (error) {
      throw await parseFunctionError(error, 'Gagal memperbarui akun pengguna.');
    }
    if (!data?.user) {
      throw new AuthServiceError('Respons server tidak lengkap saat memperbarui akun.', 500, false);
    }
    return mapProfile(data.user);
  },

  async resetUserPassword(id: string, newPassword: string): Promise<void> {
    const pErr = validatePassword(newPassword);
    if (pErr) throw new AuthServiceError(pErr, 400, false);

    const supabase = getSupabaseClient();
    const { error } = await supabase.functions.invoke<{ ok: boolean }>('admin-users', {
      body: {
        action: 'reset_password',
        id,
        newPassword,
      },
    });
    if (error) {
      throw await parseFunctionError(error, 'Gagal mereset password pengguna.');
    }
  },
};
