import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const USER_EMAIL_DOMAIN =
  (import.meta.env.VITE_USER_EMAIL_DOMAIN as string | undefined)?.trim().toLowerCase() ||
  'stokcek.app';

const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';

const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Konfigurasi Supabase belum diatur. Set VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY.'
    );
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): string | null {
  const username = normalizeUsername(raw);
  if (username.length < 3 || username.length > 32) {
    return 'Username harus terdiri dari 3–32 karakter.';
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(username)) {
    return 'Username hanya boleh berisi huruf kecil, angka, titik, garis bawah, atau tanda hubung.';
  }
  return null;
}

export function validatePassword(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length < 8) {
    return 'Password minimal 8 karakter.';
  }
  if (raw.length > 128) {
    return 'Password maksimal 128 karakter.';
  }
  return null;
}

export function usernameToEmail(rawUsername: string): string {
  const clean = normalizeUsername(rawUsername);
  if (clean.includes('@')) return clean;
  return `${clean}@${USER_EMAIL_DOMAIN}`;
}
