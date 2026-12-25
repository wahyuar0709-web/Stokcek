import { createClient } from 'npm:@supabase/supabase-js@2';

type UserRole = 'admin' | 'editor' | 'viewer';

const USER_EMAIL_DOMAIN =
  (Deno.env.get('USER_EMAIL_DOMAIN') ?? '').trim().toLowerCase() || 'stokcek.app';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function resolveCorsOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.length > 0) {
    return ALLOWED_ORIGINS.includes(origin) ? origin : null;
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.pages.dev') ||
      parsed.hostname.endsWith('.run.app')
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = resolveCorsOrigin(origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (allowed) {
    headers['Access-Control-Allow-Origin'] = allowed;
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(origin),
    },
  });
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

function validateUsername(raw: string): string | null {
  const username = normalizeUsername(raw);
  if (username.length < 3 || username.length > 32) {
    return 'Username harus terdiri dari 3–32 karakter.';
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(username)) {
    return 'Username hanya boleh berisi huruf kecil, angka, titik, garis bawah, atau tanda hubung.';
  }
  return null;
}

function validatePassword(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length < 8) {
    return 'Password minimal 8 karakter.';
  }
  if (raw.length > 128) {
    return 'Password maksimal 128 karakter.';
  }
  return null;
}

function isValidRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'editor' || value === 'viewer';
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Metode tidak diizinkan.' }, 405, origin);
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse(
      { error: 'Konfigurasi server Edge Function belum lengkap.' },
      500,
      origin
    );
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Token sesi tidak ditemukan.' }, 401, origin);
  }
  const jwt = authHeader.slice('Bearer '.length).trim();
  if (!jwt) {
    return jsonResponse({ error: 'Token sesi tidak valid.' }, 401, origin);
  }

  // 1. Verify caller JWT via anon client
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: callerAuth, error: callerErr } = await userClient.auth.getUser(jwt);
  if (callerErr || !callerAuth.user) {
    return jsonResponse(
      { error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' },
      401,
      origin
    );
  }

  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2. Verify caller profile is active & role === 'admin'
  const { data: callerProfile, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', callerAuth.user.id)
    .single();

  if (profileErr || !callerProfile || !callerProfile.is_active || callerProfile.role !== 'admin') {
    return jsonResponse(
      { error: 'Akses ditolak. Hanya Admin aktif yang dapat mengelola pengguna.' },
      403,
      origin
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Payload JSON tidak valid.' }, 400, origin);
  }

  const action = String(body.action ?? '');

  // --- Action: create ---
  if (action === 'create') {
    const username = normalizeUsername(String(body.username ?? ''));
    const uErr = validateUsername(username);
    if (uErr) return jsonResponse({ error: uErr }, 400, origin);

    const displayName = String(body.displayName ?? '').trim().slice(0, 80);
    if (!displayName) {
      return jsonResponse({ error: 'Nama tampilan wajib diisi.' }, 400, origin);
    }

    const role = body.role;
    if (!isValidRole(role)) {
      return jsonResponse(
        { error: 'Peran pengguna harus admin, editor, atau viewer.' },
        400,
        origin
      );
    }

    const password = String(body.password ?? '');
    const pErr = validatePassword(password);
    if (pErr) return jsonResponse({ error: pErr }, 400, origin);

    const { data: existingUser } = await adminClient
      .from('profiles')
      .select('id')
      .eq('username', username)
      .maybeSingle();
    if (existingUser) {
      return jsonResponse({ error: `Username "${username}" sudah digunakan.` }, 409, origin);
    }

    const email = `${username}@${USER_EMAIL_DOMAIN}`;
    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createErr || !created.user) {
      const msg = createErr?.message?.toLowerCase() ?? '';
      if (msg.includes('already') || msg.includes('exists') || msg.includes('registered')) {
        return jsonResponse({ error: `Username "${username}" sudah digunakan.` }, 409, origin);
      }
      return jsonResponse({ error: 'Gagal membuat akun pengguna.' }, 400, origin);
    }

    const now = new Date().toISOString();
    const { data: savedProfile, error: saveErr } = await adminClient
      .from('profiles')
      .upsert(
        {
          id: created.user.id,
          username,
          display_name: displayName,
          role,
          is_active: true,
          updated_at: now,
        },
        { onConflict: 'id' }
      )
      .select('id, username, display_name, role, is_active, created_at, updated_at')
      .single();

    if (saveErr || !savedProfile) {
      // Avoid orphan auth user if profile update fails
      await adminClient.auth.admin.deleteUser(created.user.id).catch(() => undefined);
      return jsonResponse({ error: 'Gagal menyimpan profil pengguna.' }, 500, origin);
    }

    return jsonResponse({ user: savedProfile }, 201, origin);
  }

  // --- Action: update ---
  if (action === 'update') {
    const targetId = body.id;
    if (!isUuid(targetId)) {
      return jsonResponse({ error: 'ID pengguna tidak valid.' }, 400, origin);
    }

    const { data: target, error: findErr } = await adminClient
      .from('profiles')
      .select('id, username, display_name, role, is_active')
      .eq('id', targetId)
      .single();
    if (findErr || !target) {
      return jsonResponse({ error: 'Akun tidak ditemukan.' }, 404, origin);
    }

    const nextRole = body.role !== undefined ? body.role : target.role;
    if (!isValidRole(nextRole)) {
      return jsonResponse({ error: 'Peran pengguna tidak valid.' }, 400, origin);
    }
    const nextActive = typeof body.isActive === 'boolean' ? body.isActive : Boolean(target.is_active);
    const nextName =
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 80)
        : target.display_name;

    if (target.id === callerAuth.user.id && (!nextActive || nextRole !== 'admin')) {
      return jsonResponse(
        {
          error:
            'Anda tidak dapat menonaktifkan atau menurunkan peran akun Admin yang sedang digunakan.',
        },
        400,
        origin
      );
    }

    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await adminClient
      .from('profiles')
      .update({
        display_name: nextName,
        role: nextRole,
        is_active: nextActive,
        updated_at: now,
      })
      .eq('id', targetId)
      .select('id, username, display_name, role, is_active, created_at, updated_at')
      .single();

    if (updErr || !updated) {
      return jsonResponse({ error: 'Gagal memperbarui profil pengguna.' }, 500, origin);
    }

    // Sync Auth ban status when toggling is_active
    if (nextActive !== Boolean(target.is_active)) {
      await adminClient.auth.admin
        .updateUserById(targetId, {
          ban_duration: nextActive ? 'none' : '876000h',
        })
        .catch(() => undefined);
    }

    // Force logout when account is deactivated or role changes
    if (!nextActive || nextRole !== target.role) {
      await adminClient.auth.admin.signOut(targetId, 'global').catch(() => undefined);
    }

    return jsonResponse({ user: updated }, 200, origin);
  }

  // --- Action: reset_password ---
  if (action === 'reset_password') {
    const targetId = body.id;
    if (!isUuid(targetId)) {
      return jsonResponse({ error: 'ID pengguna tidak valid.' }, 400, origin);
    }

    const newPassword = String(body.newPassword ?? '');
    const pErr = validatePassword(newPassword);
    if (pErr) return jsonResponse({ error: pErr }, 400, origin);

    const { data: target } = await adminClient
      .from('profiles')
      .select('id')
      .eq('id', targetId)
      .maybeSingle();
    if (!target) {
      return jsonResponse({ error: 'Akun tidak ditemukan.' }, 404, origin);
    }

    const { error: resetErr } = await adminClient.auth.admin.updateUserById(targetId, {
      password: newPassword,
    });
    if (resetErr) {
      return jsonResponse({ error: 'Gagal mereset password pengguna.' }, 400, origin);
    }

    await adminClient.auth.admin.signOut(targetId, 'global').catch(() => undefined);
    return jsonResponse({ ok: true }, 200, origin);
  }

  return jsonResponse({ error: 'Aksi admin-users tidak dikenali.' }, 400, origin);
});
