// Institute360 v167 — Multi-Tenant School & Madrasha Management SaaS Backend (Cloudflare Workers + D1)
// Includes: Central License Kill-Switch, Partial Own-Server Integration API, Embeddable Widgets & Online Admissions

// JWT signing uses a deployment secret only. Never ship a fallback secret in source code.
const JWT_ISSUER = 'Institute360';
const JWT_AUDIENCE = 'Institute360-App';

async function gzipJson(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (typeof CompressionStream === 'undefined') return { encoding: 'json', data: new TextDecoder().decode(bytes) };
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < compressed.length; i += 0x8000) binary += String.fromCharCode(...compressed.subarray(i, i + 0x8000));
  return { encoding: 'gzip-base64', data: btoa(binary) };
}
async function gunzipJson(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid backup payload');
  if (payload.encoding !== 'gzip-base64') return payload.data && typeof payload.data === 'string' ? JSON.parse(payload.data) : payload;
  if (typeof DecompressionStream === 'undefined') throw new Error('Gzip restore is not supported in this runtime');
  const binary = atob(payload.data);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

// Optional Cloudflare R2 storage keeps large snapshots out of the D1 row-size limit.
// Bind an R2 bucket as BACKUP_BUCKET in the Worker environment to enable it.
async function persistBackupPayload(env, packed) {
  const serialized = JSON.stringify(packed);
  if (env?.BACKUP_BUCKET && typeof env.BACKUP_BUCKET.put === 'function') {
    const key = `institute360/snapshots/${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}.json`;
    await env.BACKUP_BUCKET.put(key, serialized, { httpMetadata: { contentType: 'application/json' } });
    return { encoding: 'r2-object', key };
  }
  if (new TextEncoder().encode(serialized).byteLength > 1_900_000) {
    throw new Error('Backup snapshot exceeds the safe D1 row size. Bind a Cloudflare R2 bucket as BACKUP_BUCKET for large backups.');
  }
  return packed;
}

async function loadBackupPayload(env, stored) {
  if (!stored || typeof stored !== 'object') throw new Error('Invalid stored backup payload');
  if (stored.encoding === 'r2-object') {
    const key = String(stored.key || '');
    if (!key.startsWith('institute360/snapshots/') || key.includes('..')) throw new Error('Invalid backup object key');
    if (!env?.BACKUP_BUCKET || typeof env.BACKUP_BUCKET.get !== 'function') throw new Error('This backup is stored in Cloudflare R2. Bind the original bucket as BACKUP_BUCKET before restoring it.');
    const object = await env.BACKUP_BUCKET.get(key);
    if (!object) throw new Error('Backup object is missing from Cloudflare R2');
    const packed = JSON.parse(await object.text());
    return gunzipJson(packed);
  }
  return gunzipJson(stored);
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS plans (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name_en TEXT NOT NULL, name_bn TEXT NOT NULL, price_monthly INTEGER NOT NULL DEFAULT 0, price_yearly INTEGER NOT NULL DEFAULT 0, max_students INTEGER NOT NULL DEFAULT 200, max_teachers INTEGER NOT NULL DEFAULT 25, features_en TEXT DEFAULT '', features_bn TEXT DEFAULT '', is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS institutes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name_en TEXT NOT NULL, name_bn TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'school', eiin TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '', address TEXT DEFAULT '', division TEXT DEFAULT 'Chattogram', logo_data TEXT DEFAULT '', principal_name TEXT DEFAULT '', principal_title TEXT DEFAULT 'Principal', principal_speech TEXT DEFAULT '', signature_data TEXT DEFAULT '', plan_id INTEGER DEFAULT 1, billing_cycle TEXT DEFAULT 'monthly', status TEXT NOT NULL DEFAULT 'trial', subscription_start TEXT DEFAULT '', subscription_end TEXT DEFAULT '', api_key TEXT DEFAULT '', allowed_domains TEXT DEFAULT '*', integration_enabled INTEGER NOT NULL DEFAULT 1, custom_domain TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER, role TEXT NOT NULL DEFAULT 'admin', name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT DEFAULT '', password_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS subscription_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, plan_id INTEGER NOT NULL, billing_cycle TEXT NOT NULL DEFAULT 'monthly', amount INTEGER NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT 'bKash', trx_id TEXT NOT NULL, sender_phone TEXT DEFAULT '', note TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', reviewed_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS online_admissions (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, applicant_name TEXT NOT NULL, father_name TEXT DEFAULT '', mother_name TEXT DEFAULT '', guardian_phone TEXT NOT NULL, class_name TEXT NOT NULL, boarding_type TEXT DEFAULT 'day', previous_school TEXT DEFAULT '', address TEXT DEFAULT '', source_domain TEXT DEFAULT 'Institute360', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS students (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, student_uid TEXT NOT NULL, name TEXT NOT NULL, father_name TEXT DEFAULT '', mother_name TEXT DEFAULT '', phone TEXT DEFAULT '', guardian_phone TEXT DEFAULT '', class_name TEXT NOT NULL, section TEXT DEFAULT 'A', roll_no TEXT DEFAULT '1', gender TEXT DEFAULT 'Male', dob TEXT DEFAULT '', blood_group TEXT DEFAULT '', address TEXT DEFAULT '', admission_date TEXT DEFAULT '', monthly_fee INTEGER DEFAULT 0, boarding_type TEXT DEFAULT 'day', status TEXT NOT NULL DEFAULT 'active', photo_data TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS teachers (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, emp_code TEXT NOT NULL, name TEXT NOT NULL, designation TEXT DEFAULT 'Assistant Teacher', subject TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '', qualification TEXT DEFAULT '', joining_date TEXT DEFAULT '', basic_salary INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', photo_data TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, target_type TEXT NOT NULL DEFAULT 'student', target_id INTEGER NOT NULL, class_name TEXT DEFAULT '', att_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'present', note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS fees (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, receipt_no TEXT NOT NULL, student_id INTEGER NOT NULL, fee_type TEXT NOT NULL DEFAULT 'tuition', month_label TEXT DEFAULT '', amount INTEGER NOT NULL DEFAULT 0, paid_amount INTEGER NOT NULL DEFAULT 0, due_amount INTEGER NOT NULL DEFAULT 0, method TEXT DEFAULT 'Cash', status TEXT NOT NULL DEFAULT 'paid', paid_date TEXT DEFAULT '', note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS donations (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, receipt_no TEXT NOT NULL, donor_name TEXT NOT NULL, donor_phone TEXT DEFAULT '', fund_type TEXT NOT NULL DEFAULT 'lillah', amount INTEGER NOT NULL DEFAULT 0, method TEXT DEFAULT 'Cash', donation_date TEXT DEFAULT '', note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS exams (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, title_en TEXT NOT NULL, title_bn TEXT DEFAULT '', term TEXT DEFAULT 'Final', academic_year TEXT DEFAULT '2026', class_name TEXT NOT NULL, start_date TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'published', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS marks (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, exam_id INTEGER NOT NULL, student_id INTEGER NOT NULL, subject TEXT NOT NULL, full_marks INTEGER NOT NULL DEFAULT 100, obtained_marks REAL NOT NULL DEFAULT 0, grade TEXT DEFAULT '', gpa REAL DEFAULT 0, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS hifz_progress (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, student_id INTEGER NOT NULL, record_date TEXT NOT NULL, current_para INTEGER DEFAULT 1, sabak TEXT DEFAULT '', sabki TEXT DEFAULT '', amokhta TEXT DEFAULT '', quality TEXT DEFAULT 'excellent', teacher_note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS payroll (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, teacher_id INTEGER NOT NULL, month_label TEXT NOT NULL, basic_salary INTEGER DEFAULT 0, bonus INTEGER DEFAULT 0, deduction INTEGER DEFAULT 0, net_salary INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'paid', paid_date TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, category TEXT NOT NULL DEFAULT 'Utility', title TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0, expense_date TEXT NOT NULL, method TEXT DEFAULT 'Cash', note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, audience TEXT NOT NULL DEFAULT 'all', notice_date TEXT NOT NULL, is_pinned INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS routines (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, class_name TEXT NOT NULL, day_name TEXT NOT NULL, period_no INTEGER DEFAULT 1, time_slot TEXT NOT NULL, subject TEXT NOT NULL, teacher_name TEXT DEFAULT '', room_no TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS homework (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, class_name TEXT NOT NULL, subject TEXT NOT NULL, title TEXT NOT NULL, details TEXT DEFAULT '', due_date TEXT DEFAULT '', teacher_name TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS lead_inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, inquiry_type TEXT NOT NULL DEFAULT 'demo', name TEXT NOT NULL, institute_name TEXT DEFAULT '', phone TEXT NOT NULL, division TEXT DEFAULT 'Chattogram', message TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'new', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_email TEXT NOT NULL, actor_role TEXT DEFAULT '', action TEXT NOT NULL, target TEXT DEFAULT '', ip_address TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, fail_count INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS error_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT DEFAULT '', method TEXT DEFAULT '', message TEXT DEFAULT '', actor_email TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT DEFAULT '',
    district TEXT DEFAULT '',
    organization TEXT DEFAULT '',
    nid_number TEXT DEFAULT '',
    nid_doc_data TEXT DEFAULT '',
    payout_method TEXT DEFAULT 'bKash',
    payout_account TEXT DEFAULT '',
    commission_rate REAL NOT NULL DEFAULT 30,
    tier TEXT NOT NULL DEFAULT 'reseller',
    agreement_version TEXT DEFAULT 'v1.0',
    agreement_accepted INTEGER NOT NULL DEFAULT 0,
    agreement_accepted_at TEXT DEFAULT '',
    signature_data TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS partner_commissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_id INTEGER NOT NULL REFERENCES partners(id),
    institute_id INTEGER NOT NULL REFERENCES institutes(id),
    payment_id INTEGER UNIQUE,
    payment_amount REAL NOT NULL DEFAULT 0,
    commission_rate REAL NOT NULL DEFAULT 30,
    commission_amount REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'unpaid',
    paid_at TEXT DEFAULT '',
    payout_ref TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partners_code ON partners(code)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_comm_partner ON partner_commissions(partner_id, status)`,
  `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS principal_history (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, principal_name TEXT NOT NULL, principal_title TEXT DEFAULT 'Principal', phone TEXT DEFAULT '', email TEXT DEFAULT '', from_date TEXT DEFAULT '', to_date TEXT DEFAULT '', note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')), FOREIGN KEY (institute_id) REFERENCES institutes(id) ON DELETE CASCADE)`,
  `CREATE INDEX IF NOT EXISTS idx_principal_history_inst ON principal_history (institute_id, id DESC)`,
  `CREATE TABLE IF NOT EXISTS boarding_rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, room_no TEXT NOT NULL, building_name TEXT DEFAULT 'Main Boarding', capacity INTEGER DEFAULT 10, warden_name TEXT DEFAULT '', monthly_seat_fee INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS staff_activity_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, staff_uid TEXT DEFAULT '', actor_name TEXT DEFAULT '', actor_email TEXT NOT NULL, actor_role TEXT DEFAULT '', action TEXT NOT NULL, details TEXT DEFAULT '', ip_address TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS staff_leaves (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, user_id INTEGER NOT NULL, staff_uid TEXT DEFAULT '', staff_name TEXT NOT NULL, staff_role TEXT DEFAULT 'teacher', from_date TEXT NOT NULL, to_date TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS library_books (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, book_code TEXT NOT NULL, title TEXT NOT NULL, author TEXT DEFAULT '', category TEXT DEFAULT 'General', issued_to TEXT DEFAULT '', issue_date TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'available', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS transport_routes (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, route_name TEXT NOT NULL, vehicle_no TEXT DEFAULT '', driver_name TEXT DEFAULT '', driver_phone TEXT DEFAULT '', monthly_fare INTEGER DEFAULT 0, pickup_points TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, payment_ref TEXT UNIQUE NOT NULL, institute_id INTEGER, user_id INTEGER, student_id INTEGER, payment_category TEXT NOT NULL DEFAULT 'subscription', plan_id INTEGER, billing_cycle TEXT DEFAULT 'monthly', base_amount REAL NOT NULL DEFAULT 0, charge_percent REAL NOT NULL DEFAULT 1.5, charge_amount INTEGER NOT NULL DEFAULT 0, total_amount INTEGER NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT 'bKash', trx_id TEXT UNIQUE, sender_phone TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', subscription_applied INTEGER NOT NULL DEFAULT 0, gateway_payload TEXT DEFAULT '', note TEXT DEFAULT '', reviewed_by TEXT DEFAULT '', reviewed_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS auto_backups (id INTEGER PRIMARY KEY AUTOINCREMENT, backup_date TEXT NOT NULL, summary_text TEXT DEFAULT '', payload_json TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))`
];

function securityHeaders(isPublicWidget = false) {
  const frameAncestors = isPublicWidget ? '*' : "'self'";
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "script-src-elem 'self'",
    "script-src-attr 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-src 'self' https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
    "upgrade-insecure-requests"
  ].join('; ');
  const h = {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Permitted-Cross-Domain-Policies': 'none'
  };
  if (!isPublicWidget) h['X-Frame-Options'] = 'SAMEORIGIN';
  return h;
}

function parseCookies(request) {
  const raw = request.headers.get('Cookie') || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      try { out[key] = decodeURIComponent(value); } catch { out[key] = ''; }
    }
  }
  return out;
}
function makeSessionCookies(token, csrfToken, isHttps = true, maxAge = 86400) {
  const sec = isHttps ? '; Secure' : '';
  return [
    `i360_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${sec}`,
    `i360_csrf=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax; Max-Age=${maxAge}${sec}`
  ];
}
function clearSessionCookies(isHttps = true) {
  const sec = isHttps ? '; Secure' : '';
  return [
    `i360_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${sec}`,
    `i360_csrf=; Path=/; SameSite=Lax; Max-Age=0${sec}`
  ];
}

function jsonRes(data, status = 200, extraOrCookies = {}, isPublicWidget = false) {
  const isArr = Array.isArray(extraOrCookies);
  const extraHeaders = isArr ? {} : (extraOrCookies || {});
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(isPublicWidget ? {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Institute-Key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    } : {}),
    'X-Robots-Tag': 'noindex, nofollow',
    ...securityHeaders(isPublicWidget),
    ...extraHeaders
  });
  if (isArr) {
    for (const c of extraOrCookies) headers.append('Set-Cookie', c);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function padRoll(r) { const s = String(r ?? '').trim(); if (!s) return '01'; return /^\d+$/.test(s) ? s.padStart(2, '0') : s; }
const BD_OFFSET_MS = 6 * 3600 * 1000;
function todayISO() { return new Date(Date.now() + BD_OFFSET_MS).toISOString().slice(0, 10); }
function nowBdISO() { return new Date(Date.now() + BD_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19); }
function addDaysISO(baseDateStr, days) {
  const base = baseDateStr ? new Date(baseDateStr) : new Date();
  const d = Number.isNaN(base.getTime()) ? new Date() : base;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function genApiKey(prefix = 'i360_live_') {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return prefix + Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
}
function calcGrade(obtained, full = 100) {
  const pct = full > 0 ? (Number(obtained) / Number(full)) * 100 : 0;
  if (pct >= 80) return { grade: 'A+', gpa: 5.0 };
  if (pct >= 70) return { grade: 'A', gpa: 4.0 };
  if (pct >= 60) return { grade: 'A-', gpa: 3.5 };
  if (pct >= 50) return { grade: 'B', gpa: 3.0 };
  if (pct >= 40) return { grade: 'C', gpa: 2.0 };
  if (pct >= 33) return { grade: 'D', gpa: 1.0 };
  return { grade: 'F', gpa: 0.0 };
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const maxLen = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0 && sa.length > 0;
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Atomic fixed-window limiter. A D1 error fails closed rather than silently disabling protection.
async function consumeRateLimit(db, key, limit = 30, windowSec = 900) {
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const row = await db.prepare(`
      INSERT INTO login_attempts (key, fail_count, locked_until)
      VALUES (?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET
        fail_count = CASE
          WHEN login_attempts.locked_until <= ? THEN 1
          ELSE login_attempts.fail_count + 1
        END,
        locked_until = CASE
          WHEN login_attempts.locked_until <= ? THEN ?
          ELSE login_attempts.locked_until
        END
      RETURNING fail_count, locked_until
    `).bind(key, nowSec + windowSec, nowSec, nowSec, nowSec + windowSec).first();
    return Boolean(row) && Number(row.fail_count || 0) <= limit;
  } catch {
    return false;
  }
}

function safePublicStudent(s) {
  if (!s) return null;
  return {
    id: s.id,
    student_uid: s.student_uid,
    name: s.name,
    father_name: s.father_name || '',
    class_name: s.class_name || '',
    section: s.section || 'A',
    study_group: s.study_group || 'General',
    shift_name: s.shift_name || 'Morning',
    roll_no: s.roll_no || '',
    boarding_type: s.boarding_type || 'day',
    monthly_fee: Number(s.monthly_fee || 0),
    guardian_phone: s.guardian_phone || '',
    photo_data: s.photo_data || '',
    status: s.status || 'active'
  };
}

function safePublicAttendance(rows) {
  return (Array.isArray(rows) ? rows : []).map(r => ({
    id: r.id,
    class_name: r.class_name || '',
    att_date: r.att_date || '',
    status: r.status || 'present'
  }));
}

// Cloudflare Workers Web Crypto enforces a hard 100,000-iteration ceiling for PBKDF2.
const PASSWORD_HASH_ITERATIONS = 100000;

async function pbkdf2Hex(password, saltHex, iterations = PASSWORD_HASH_ITERATIONS) {
  const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password || '')), { name: 'PBKDF2' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(saltHex), iterations, hash: 'SHA-256' }, keyMat, 256);
  return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
}


const TOTP_B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function generateBase32Secret(len = 20) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let bits = 0, val = 0, out = '';
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) { out += TOTP_B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += TOTP_B32[(val << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0;
  const out = [];
  for (const ch of clean) {
    const idx = TOTP_B32.indexOf(ch);
    if (idx < 0) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return new Uint8Array(out);
}
async function totpCodeAt(secretB32, unixSec) {
  const keyBytes = base32Decode(secretB32);
  const counter = Math.floor(unixSec / 30);
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
  const offset = sig[sig.length - 1] & 0x0f;
  const bin = ((sig[offset] & 0x7f) << 24) | ((sig[offset + 1] & 0xff) << 16) | ((sig[offset + 2] & 0xff) << 8) | (sig[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}
function generateRecoveryCodes(count = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = [];
  for (let i = 0; i < count; i++) {
    const arr = new Uint8Array(8);
    crypto.getRandomValues(arr);
    const s = Array.from(arr, b => chars[b % chars.length]).join('');
    codes.push(s.slice(0, 4) + '-' + s.slice(4));
  }
  return codes;
}
async function verifyTotp(secretB32, inputCode) {
  const clean = String(inputCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secretB32) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  for (const drift of [-30, 0, 30]) {
    const expected = await totpCodeAt(secretB32, nowSec + drift);
    if (timingSafeEqual(clean, expected)) return true;
  }
  return false;
}

async function hashPassword(password) {
  const saltArr = new Uint8Array(16);
  crypto.getRandomValues(saltArr);
  const saltHex = Array.from(saltArr).map(b => b.toString(16).padStart(2, '0')).join('');
  const hash = await pbkdf2Hex(password, saltHex, PASSWORD_HASH_ITERATIONS);
  return `pbkdf2$${PASSWORD_HASH_ITERATIONS}$${saltHex}$${hash}`;
}

async function verifyPassword(password, storedHash) {
  if (!storedHash) return false;
  if (storedHash.startsWith('pbkdf2$')) {
    const [, iterStr, saltHex, expected] = storedHash.split('$');
    const iterations = Number(iterStr);
    if (!Number.isSafeInteger(iterations) || iterations < 10000 || iterations > 100000 ||
        !/^[a-f0-9]{32}$/i.test(String(saltHex || '')) || !/^[a-f0-9]{64}$/i.test(String(expected || ''))) {
      return false;
    }
    const derived = await pbkdf2Hex(password, saltHex, iterations);
    return timingSafeEqual(derived, expected);
  }
  const legacy = await sha256Hex('i360_salt_v1::' + String(password || ''));
  return timingSafeEqual(legacy, storedHash);
}

async function logAudit(db, actorEmail, actorRole, action, target, request) {
  const ip = request?.headers?.get('CF-Connecting-IP') || request?.headers?.get('X-Forwarded-For') || 'unknown';
  try {
    await db.prepare('INSERT INTO audit_logs (actor_email, actor_role, action, target, ip_address) VALUES (?, ?, ?, ?, ?)')
      .bind(String(actorEmail || 'system'), String(actorRole || ''), String(action), String(target || ''), String(ip)).run();
  } catch {}
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(b64) {
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function signToken(payload, secret) {
  secret = String(secret || '').trim();
  if (secret.length < 32) throw new Error('JWT_SECRET must be configured as a random secret of at least 32 characters.');
  const now = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = toBase64Url(JSON.stringify({ ...payload, iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: now, exp: now + 60 * 60 * 24 }));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${body}`));
  const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${header}.${body}.${sig}`;
}
async function verifyToken(token, secret) {
  secret = String(secret || '').trim();
  if (secret.length < 32 || !token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  let headerPayload;
  try { headerPayload = JSON.parse(fromBase64Url(header)); } catch { return null; }
  if (headerPayload.alg !== 'HS256' || headerPayload.typ !== 'JWT') return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const pad = sig.length % 4 === 0 ? '' : '='.repeat(4 - (sig.length % 4));
  const bin = atob(sig.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const sigBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) sigBytes[i] = bin.charCodeAt(i);
  const ok = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(`${header}.${body}`));
  if (!ok) return null;
  const payload = JSON.parse(fromBase64Url(body));
  if (!payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) return null;
  if (payload.iss !== JWT_ISSUER || payload.aud !== JWT_AUDIENCE) return null;
  return payload;
}

function isDomainAllowed(allowedDomainsStr, originOrReferer) {
  const raw = String(allowedDomainsStr || '*').trim();
  if (!raw || raw === '*') return true;
  if (!originOrReferer) return true;
  const normHost = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/^www\./, '');
  try {
    const host = normHost(new URL(originOrReferer).hostname);
    const list = raw.split(',').map(normHost).filter(Boolean);
    if (!host || !list.length) return false;
    return list.some(d => d === '*' || host === d || host.endsWith('.' + d));
  } catch {
    return false;
  }
}

async function checkLicenseActive(db, inst) {
  if (!inst) return { ok: false, reason: 'Institute not found' };
  if (inst.status === 'suspended') {
    return { ok: false, reason: 'Institute is suspended by Institute360.' };
  }
  if (Number(inst.integration_enabled) === 0) {
    return { ok: false, reason: 'External server integration disabled by Institute360 Administrator.' };
  }
  const rootId = Number(inst.parent_institute_id || inst.id);
  const billingInst = (inst.parent_institute_id && rootId)
    ? ((await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(rootId).first()) || inst)
    : inst;
  if (billingInst.status === 'suspended' || billingInst.status === 'expired') {
    return { ok: false, reason: 'Subscription inactive or suspended by Institute360.' };
  }
  if (billingInst.subscription_end && billingInst.subscription_end < todayISO() && billingInst.status !== 'trial') {
    return { ok: false, reason: 'Subscription expired. Please renew on Institute360.' };
  }
  const plan = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(Number(billingInst.plan_id || 1)).first();
  const planCode = String(plan?.code || 'starter').toLowerCase();
  if (billingInst.status !== 'trial' && planCode !== 'enterprise') {
    return { ok: false, reason: 'API Integration requires Unlimited Pro plan. Please upgrade your subscription.' };
  }
  return { ok: true };
}

async function getMaintenanceState(db) {
  try {
    const rows = (await db.prepare("SELECT key, value FROM settings WHERE key IN ('maintenance_mode','maintenance_message','maintenance_eta')").all()).results || [];
    const m = Object.fromEntries(rows.map(r => [r.key, r.value]));
    return {
      active: String(m.maintenance_mode || '0') === '1',
      message: m.maintenance_message || 'System is under scheduled maintenance. We will be back online shortly.',
      eta: m.maintenance_eta || ''
    };
  } catch { return { active: false, message: '', eta: '' }; }
}

async function hasMaintenanceBypass(request, env) {
  try {
    const raw = request.headers.get('Cookie') || '';
    const m = raw.match(/(?:^|;\s*)i360_maint_bypass=([^;]+)/);
    if (!m || !env.JWT_SECRET) return false;
    const p = await verifyToken(decodeURIComponent(m[1]), env.JWT_SECRET);
    return Boolean(p && p.maint_bypass === true);
  } catch { return false; }
}

function isDemoInstituteCode(code) {
  return ['SCH101', 'ALI202', 'QWM303'].includes(String(code || '').trim().toUpperCase());
}

async function isWhiteLabelActive(db, instId) {
  if (!instId) return false;
  try {
    const row = await db.prepare("SELECT id FROM institute_addons WHERE institute_id = ? AND feature_key = 'white_label' AND status = 'active' AND (expires_at = '' OR expires_at >= ?) LIMIT 1").bind(instId, todayISO()).first();
    return Boolean(row);
  } catch { return false; }
}

async function getActiveInstituteAddons(db, instId) {
  if (!instId) return [];
  const today = todayISO();
  const rows = (await db.prepare(`SELECT ia.*, ac.name_en, ac.name_bn, ac.quota_students, ac.quota_teachers, ac.category FROM institute_addons ia LEFT JOIN addon_catalog ac ON ia.addon_id = ac.id WHERE ia.institute_id = ? AND ia.status = 'active' AND (ia.expires_at = '' OR ia.expires_at >= ?)`).bind(instId, today).all()).results || [];
  return rows;
}

async function getOrgFamilyCounts(db, inst) {
  const rootId = Number(inst?.parent_institute_id || inst?.id || 0);
  if (!rootId) return { students: 0, teachers: 0, root_id: 0 };
  const sRow = await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id IN (SELECT id FROM institutes WHERE id = ? OR parent_institute_id = ?)').bind(rootId, rootId).first();
  const tRow = await db.prepare('SELECT COUNT(*) as c FROM teachers WHERE institute_id IN (SELECT id FROM institutes WHERE id = ? OR parent_institute_id = ?)').bind(rootId, rootId).first();
  return { students: Number(sRow?.c || 0), teachers: Number(tRow?.c || 0), root_id: rootId };
}

async function getEffectiveLimits(db, inst) {
  const rootId = Number(inst?.parent_institute_id || inst?.id || 0);
  const rootInst = (inst?.parent_institute_id && rootId)
    ? ((await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(rootId).first()) || inst)
    : inst;
  const plan = await getInstitutePlan(db, rootInst);
  const addons = await getActiveInstituteAddons(db, rootId);
  const extraS = addons.reduce((a, b) => a + Number(b.quota_students || 0), 0);
  const extraT = addons.reduce((a, b) => a + Number(b.quota_teachers || 0), 0);
  const orgCounts = await getOrgFamilyCounts(db, rootInst);
  return {
    plan,
    extra_students: extraS,
    extra_teachers: extraT,
    max_students: Number(plan.max_students || 250) + extraS,
    max_teachers: Number(plan.max_teachers || 25) + extraT,
    org_students: orgCounts.students,
    org_teachers: orgCounts.teachers,
    active_addons: addons
  };
}

async function getInstitutePlan(db, inst) {
  const p = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(Number(inst?.plan_id || 1)).first();
  return p || { id: 1, code: 'starter', name_en: 'Starter', max_students: 250, max_teachers: 25 };
}

async function checkPlanFeature(db, inst, featureKey, userRole = '') {
  if (userRole === 'superadmin') return { ok: true };
  if (!inst) return { ok: false, error: 'Institute not found.' };
  const plan = await getInstitutePlan(db, inst);
  const code = String(plan.code || 'starter').toLowerCase();
  if (inst.status === 'trial') return { ok: true, plan };
  if (code === 'enterprise') return { ok: true, plan };
  try {
    const rootFeatureId = Number(inst.parent_institute_id || inst.id);
    const unlocked = await db.prepare(`SELECT id FROM institute_addons WHERE institute_id IN (?, ?) AND feature_key = ? AND status = 'active' AND (expires_at = '' OR expires_at >= ?) LIMIT 1`).bind(inst.id, rootFeatureId, featureKey, todayISO()).first();
    if (unlocked) return { ok: true, plan, via_addon: true };
  } catch {}
  if (code === 'standard') {
    if (featureKey === 'integration') {
      return { ok: false, error: 'API Integration & Custom Domain requires the Unlimited Pro plan or the API Integration Add-on from Feature Store.', required_plan: 'Unlimited Pro', upgrade_required: true };
    }
    return { ok: true, plan };
  }
  const restricted = {
    payroll: 'Accounting & Bulk Payroll requires the Standard plan or the Payroll Add-on from Feature Store.',
    admission: 'Online Admission requires the Standard plan or the Online Admission Add-on from Feature Store.',
    sms: 'SMS & WhatsApp Integration requires the Standard plan or the SMS Add-on from Feature Store.',
    integration: 'API Integration requires the Unlimited Pro plan or the API Integration Add-on from Feature Store.',
    custom_forms: 'Custom Student Data Forms requires the Standard plan or the Custom Forms Add-on from Feature Store.'
  };
  if (restricted[featureKey]) {
    return { ok: false, error: restricted[featureKey], required_plan: featureKey === 'integration' ? 'Unlimited Pro' : 'Standard', upgrade_required: true };
  }
  return { ok: true, plan };
}

async function validatePromoCode(db, rawCode, baseAmount, planCode = '') {
  const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!code) return { ok: false, error: 'Promo code is empty.' };
  const p = await db.prepare('SELECT * FROM promo_codes WHERE upper(code) = ?').bind(code).first();
  if (!p) return { ok: false, error: 'Invalid promo code.' };
  if (Number(p.is_active) !== 1) return { ok: false, error: 'This promo code is currently paused.' };
  if (p.expires_at && p.expires_at < todayISO()) return { ok: false, error: 'This promo code has expired.' };
  if (Number(p.max_uses || 0) > 0 && Number(p.used_count || 0) >= Number(p.max_uses)) {
    return { ok: false, error: 'This promo code has reached its maximum usage limit.' };
  }
  const targetPlan = String(p.applicable_plan || 'ALL').trim().toLowerCase();
  const selPlan = String(planCode || '').trim().toLowerCase();
  if (targetPlan && targetPlan !== 'all' && selPlan && selPlan !== targetPlan) {
    const planLabel = targetPlan === 'enterprise' ? 'Unlimited Pro' : (targetPlan === 'standard' ? 'Standard Plan' : 'Starter Plan');
    return { ok: false, error: `Promo code ${p.code} is only valid for ${planLabel}.` };
  }
  const base = Math.max(0, Number(baseAmount || 0));
  let disc = 0;
  if (p.discount_type === 'fixed') {
    disc = Math.min(base, Math.max(0, Math.round(Number(p.discount_value || 0))));
  } else {
    const pct = Math.min(90, Math.max(0, Number(p.discount_value || 0)));
    disc = Math.round((base * pct) / 100);
  }
  const finalBase = Math.max(100, base - disc);
  return { ok: true, promo: p, code: p.code, applicable_plan: p.applicable_plan || 'ALL', discount_type: p.discount_type, discount_value: Number(p.discount_value || 0), discount_amount: disc, final_base: finalBase };
}

async function sendOwnerAlert(db, title, details) {
  try {
    const rows = (await db.prepare("SELECT key, value FROM settings WHERE key IN ('telegram_bot_token','telegram_chat_id','whatsapp_webhook_url')").all()).results || [];
    const cfg = Object.fromEntries(rows.map(r => [r.key, String(r.value || '').trim()]));
    const msg = `Institute360 Alert: ${title}\n${details}\nTime: ${nowBdISO().slice(0, 16)} BST (BD)`;
    const sent = [];
    if (cfg.telegram_bot_token && cfg.telegram_chat_id) {
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${cfg.telegram_bot_token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: cfg.telegram_chat_id, text: msg })
        });
        sent.push(tgRes.ok ? 'telegram:ok' : `telegram:http_${tgRes.status}`);
      } catch (e) { sent.push('telegram:err'); }
    }
    if (cfg.whatsapp_webhook_url && /^https?:\/\//i.test(cfg.whatsapp_webhook_url)) {
      try {
        if (cfg.whatsapp_webhook_url.includes('{text}')) {
          const url = cfg.whatsapp_webhook_url.replaceAll('{text}', encodeURIComponent(msg));
          const waRes = await fetch(url, { method: 'GET' });
          sent.push(waRes.ok ? 'whatsapp:ok' : `whatsapp:http_${waRes.status}`);
        } else {
          const waRes = await fetch(cfg.whatsapp_webhook_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ event: title, text: msg, message: msg })
          });
          sent.push(waRes.ok ? 'whatsapp:ok' : `whatsapp:http_${waRes.status}`);
        }
      } catch (e) { sent.push('whatsapp:err'); }
    }
    return sent;
  } catch {
    return [];
  }
}

async function logStaffActivity(db, instituteId, userObj, action, details, request) {
  if (!instituteId) return;
  const ip = request?.headers?.get('CF-Connecting-IP') || request?.headers?.get('X-Forwarded-For') || 'unknown';
  try {
    await db.prepare('INSERT INTO staff_activity_logs (institute_id, staff_uid, actor_name, actor_email, actor_role, action, details, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(Number(instituteId), String(userObj?.staff_uid || ''), String(userObj?.name || ''), String(userObj?.email || ''), String(userObj?.role || ''), String(action), String(details || ''), String(ip)).run();
  } catch {}
}

let dbReady = false;
let lastIssueAlertTs = 0;
async function notifyIssueAlert(db, title, detail) {
  const now = Date.now();
  if (now - lastIssueAlertTs < 300000) return; // 5-minute anti-spam cooldown
  lastIssueAlertTs = now;
  try { await sendOwnerAlert(db, title, detail); } catch {}
}
const CURRENT_SCHEMA_VERSION = 'v189_partner_hardening';
async function ensureDbInitialized(db, env = {}) {
  if (dbReady) return;
  // 1-query Cold-Start Fast-Path: skip 90+ DDL statements if DB is already migrated to current schema
  try {
    const mig = await db.prepare('SELECT version FROM schema_migrations WHERE version = ?').bind(CURRENT_SCHEMA_VERSION).first();
    if (mig) {
      dbReady = true;
      return;
    }
  } catch {}
  for (const stmt of SCHEMA_STATEMENTS) {
    await db.prepare(stmt).run();
  }
  // Safe migrations for existing v1 databases
  const alters = [
    `ALTER TABLE institutes ADD COLUMN principal_speech TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN document_signatures TEXT DEFAULT '{}'`,
    `ALTER TABLE students ADD COLUMN fee_waiver_type TEXT DEFAULT 'none'`,
    `ALTER TABLE students ADD COLUMN fee_waiver_percent INTEGER DEFAULT 0`,
    `ALTER TABLE students ADD COLUMN fee_waiver_note TEXT DEFAULT ''`,
    `ALTER TABLE marks ADD COLUMN is_optional INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE institutes ADD COLUMN parent_institute_id INTEGER DEFAULT NULL`,
    `ALTER TABLE institutes ADD COLUMN branch_name TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN api_key TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN allowed_domains TEXT DEFAULT '*'`,
    `ALTER TABLE institutes ADD COLUMN integration_enabled INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE institutes ADD COLUMN referred_by TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN custom_domain TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN fee_payment_info TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN fee_charge_percent REAL DEFAULT 1.5`,
    `ALTER TABLE institutes ADD COLUMN fee_payment_mode TEXT DEFAULT 'manual'`,
    `ALTER TABLE institutes ADD COLUMN fee_payment_methods TEXT DEFAULT 'bKash,Nagad,Rocket,Bank'`,
    `ALTER TABLE institutes ADD COLUMN sms_provider TEXT DEFAULT 'bulksmsbd'`,
    `ALTER TABLE institutes ADD COLUMN sms_api_key TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN sms_sender_id TEXT DEFAULT ''`,
    `ALTER TABLE institutes ADD COLUMN campus_lat REAL DEFAULT 0`,
    `ALTER TABLE institutes ADD COLUMN campus_lng REAL DEFAULT 0`,
    `ALTER TABLE institutes ADD COLUMN campus_radius_m INTEGER DEFAULT 50`,
    `ALTER TABLE students ADD COLUMN room_no TEXT DEFAULT ''`,
    `ALTER TABLE students ADD COLUMN study_group TEXT DEFAULT 'General'`,
    `ALTER TABLE students ADD COLUMN shift_name TEXT DEFAULT 'Morning'`,
    `ALTER TABLE payroll ADD COLUMN method TEXT DEFAULT 'Cash'`,
    `ALTER TABLE payroll ADD COLUMN note TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN dob TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN birth_reg_no TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN gender TEXT DEFAULT 'Male'`,
    `ALTER TABLE online_admissions ADD COLUMN blood_group TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN religion TEXT DEFAULT 'Islam'`,
    `ALTER TABLE online_admissions ADD COLUMN guardian_nid TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN guardian_name TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN guardian_occupation TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN permanent_address TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN shift_name TEXT DEFAULT 'Morning'`,
    `ALTER TABLE online_admissions ADD COLUMN study_group TEXT DEFAULT 'General'`,
    `ALTER TABLE online_admissions ADD COLUMN previous_class TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN previous_result TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN lillah_orphan TEXT DEFAULT 'no'`,
    `ALTER TABLE online_admissions ADD COLUMN photo_data TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN admission_fee_method TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN admission_fee_trx TEXT DEFAULT ''`,
    `ALTER TABLE online_admissions ADD COLUMN admission_fee_amount INTEGER DEFAULT 0`,
    `ALTER TABLE routines ADD COLUMN shift_name TEXT DEFAULT 'Morning'`,
    `ALTER TABLE routines ADD COLUMN section TEXT DEFAULT 'A'`,
    `ALTER TABLE homework ADD COLUMN shift_name TEXT DEFAULT 'Morning'`,
    `ALTER TABLE homework ADD COLUMN section TEXT DEFAULT 'A'`,
    `ALTER TABLE users ADD COLUMN staff_uid TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN designation TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN totp_secret TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE users ADD COLUMN login_approved INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE users ADD COLUMN totp_backup_codes TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN last_login_ip TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN last_login_at TEXT DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN login_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE users ADD COLUMN assigned_class TEXT DEFAULT 'ALL'`,
    `ALTER TABLE users ADD COLUMN sa_role TEXT DEFAULT 'owner'`,
    `ALTER TABLE users ADD COLUMN access_expires_at TEXT DEFAULT ''`,
    `ALTER TABLE promo_codes ADD COLUMN partner_name TEXT DEFAULT ''`,
    `ALTER TABLE promo_codes ADD COLUMN commission_percent REAL NOT NULL DEFAULT 0`,
    `ALTER TABLE promo_codes ADD COLUMN applicable_plan TEXT DEFAULT 'ALL'`
  ];
  for (const sql of alters) { try { await db.prepare(sql).run(); } catch {} }
  const indexes = [
    `CREATE INDEX IF NOT EXISTS idx_students_inst_cls ON students (institute_id, class_name, status)`,
    `CREATE INDEX IF NOT EXISTS idx_teachers_inst ON teachers (institute_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_attendance_inst_date ON attendance (institute_id, att_date, target_type)`,
    `CREATE INDEX IF NOT EXISTS idx_fees_inst_stu ON fees (institute_id, student_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_payments_inst_st ON payments (institute_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_payments_trx ON payments (trx_id)`,
    `CREATE INDEX IF NOT EXISTS idx_payroll_inst_tc ON payroll (institute_id, teacher_id)`,
    `CREATE INDEX IF NOT EXISTS idx_marks_inst_ex_st ON marks (institute_id, exam_id, student_id)`,
    `CREATE INDEX IF NOT EXISTS idx_admissions_inst_st ON online_admissions (institute_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at)`,
    `CREATE TABLE IF NOT EXISTS trash_bin (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, entity_type TEXT NOT NULL, record_id INTEGER NOT NULL, title TEXT DEFAULT '', record_json TEXT NOT NULL, delete_reason TEXT DEFAULT '', deleted_by_email TEXT DEFAULT '', deleted_by_name TEXT DEFAULT '', deleted_at TEXT DEFAULT (datetime('now')), expires_at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS idx_trash_inst ON trash_bin (institute_id, expires_at DESC)`,
    `CREATE TABLE IF NOT EXISTS promo_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, discount_type TEXT NOT NULL DEFAULT 'percent', discount_value REAL NOT NULL DEFAULT 10, max_uses INTEGER NOT NULL DEFAULT 0, used_count INTEGER NOT NULL DEFAULT 0, expires_at TEXT DEFAULT '', note TEXT DEFAULT '', partner_name TEXT DEFAULT '', commission_percent REAL NOT NULL DEFAULT 0, applicable_plan TEXT DEFAULT 'ALL', is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS idx_promo_code ON promo_codes (code, is_active)`,
    `CREATE TABLE IF NOT EXISTS partner_payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id INTEGER NOT NULL, promo_code TEXT NOT NULL, partner_name TEXT DEFAULT '', amount INTEGER NOT NULL DEFAULT 0, method TEXT DEFAULT 'bKash', trx_id TEXT DEFAULT '', note TEXT DEFAULT '', paid_date TEXT NOT NULL, paid_by TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS addon_catalog (id INTEGER PRIMARY KEY AUTOINCREMENT, feature_key TEXT UNIQUE NOT NULL, name_en TEXT NOT NULL, name_bn TEXT DEFAULT '', description_en TEXT DEFAULT '', description_bn TEXT DEFAULT '', category TEXT DEFAULT 'feature', billing_type TEXT NOT NULL DEFAULT 'monthly', price_bdt INTEGER NOT NULL DEFAULT 500, quota_students INTEGER NOT NULL DEFAULT 0, quota_teachers INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 10, created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS institute_addons (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, addon_id INTEGER NOT NULL, feature_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', fee_paid INTEGER NOT NULL DEFAULT 0, payment_method TEXT DEFAULT 'bKash', trx_id TEXT DEFAULT '', note TEXT DEFAULT '', granted_by TEXT DEFAULT '', starts_at TEXT DEFAULT '', expires_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS idx_inst_addons ON institute_addons (institute_id, feature_key, status)`,
    `CREATE TABLE IF NOT EXISTS support_tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, institute_code TEXT DEFAULT '', institute_name TEXT DEFAULT '', created_by_email TEXT DEFAULT '', subject TEXT NOT NULL, category TEXT DEFAULT 'General', message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', admin_reply TEXT DEFAULT '', replied_by TEXT DEFAULT '', replied_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS idx_tickets_inst ON support_tickets (institute_id, status)`,
    `CREATE TABLE IF NOT EXISTS custom_forms (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, form_code TEXT UNIQUE NOT NULL, title TEXT NOT NULL, description TEXT DEFAULT '', target_class TEXT DEFAULT 'ALL', fields_json TEXT NOT NULL DEFAULT '[]', is_active INTEGER NOT NULL DEFAULT 1, deadline TEXT DEFAULT '', created_by TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS idx_custom_forms_inst ON custom_forms (institute_id, is_active)`,
    `CREATE TABLE IF NOT EXISTS custom_form_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, form_id INTEGER NOT NULL, institute_id INTEGER NOT NULL, student_id INTEGER, student_uid TEXT DEFAULT '', student_name TEXT NOT NULL, class_name TEXT DEFAULT '', roll_no TEXT DEFAULT '', phone TEXT DEFAULT '', answers_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'submitted', admin_note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS idx_form_subs_form ON custom_form_submissions (form_id, institute_id)`
  ];
  for (const sql of indexes) { try { await db.prepare(sql).run(); } catch {} }

  // Data-integrity guards. Triggers are backwards-compatible with existing rows:
  // they validate new writes without requiring a risky table-rebuild migration.
  const integrityTriggers = [
    `CREATE TRIGGER IF NOT EXISTS trg_fees_student_same_institute_insert BEFORE INSERT ON fees
      WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Fee student must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_fees_student_same_institute_update BEFORE UPDATE OF student_id, institute_id ON fees
      WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Fee student must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_marks_refs_same_institute_insert BEFORE INSERT ON marks
      WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
        OR NOT EXISTS (SELECT 1 FROM exams e WHERE e.id = NEW.exam_id AND e.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Mark student and exam must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_marks_refs_same_institute_update BEFORE UPDATE OF student_id, exam_id, institute_id ON marks
      WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
        OR NOT EXISTS (SELECT 1 FROM exams e WHERE e.id = NEW.exam_id AND e.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Mark student and exam must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_hifz_student_same_institute_insert BEFORE INSERT ON hifz_progress
      WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Hifz student must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_hifz_student_same_institute_update BEFORE UPDATE OF student_id, institute_id ON hifz_progress
      WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Hifz student must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_payroll_teacher_same_institute_insert BEFORE INSERT ON payroll
      WHEN NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.teacher_id AND t.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Payroll teacher must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_payroll_teacher_same_institute_update BEFORE UPDATE OF teacher_id, institute_id ON payroll
      WHEN NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.teacher_id AND t.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Payroll teacher must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_form_submission_refs_same_institute_insert BEFORE INSERT ON custom_form_submissions
      WHEN NOT EXISTS (SELECT 1 FROM custom_forms f WHERE f.id = NEW.form_id AND f.institute_id = NEW.institute_id)
        OR (NEW.student_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id))
      BEGIN SELECT RAISE(ABORT, 'Form and student must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_form_submission_refs_same_institute_update BEFORE UPDATE OF form_id, student_id, institute_id ON custom_form_submissions
      WHEN NOT EXISTS (SELECT 1 FROM custom_forms f WHERE f.id = NEW.form_id AND f.institute_id = NEW.institute_id)
        OR (NEW.student_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id))
      BEGIN SELECT RAISE(ABORT, 'Form and student must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_attendance_student_same_institute_insert BEFORE INSERT ON attendance
      WHEN lower(NEW.target_type) = 'student' AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.target_id AND s.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Attendance student must belong to the same institute'); END`,
    `DROP TRIGGER IF EXISTS trg_attendance_teacher_same_institute_insert`,
    `CREATE TRIGGER IF NOT EXISTS trg_attendance_teacher_same_institute_insert BEFORE INSERT ON attendance
      WHEN lower(NEW.target_type) IN ('teacher','staff')
        AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.target_id AND t.institute_id = NEW.institute_id)
        AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.target_id AND u.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Attendance teacher/staff must belong to the same institute'); END`,
    `CREATE TRIGGER IF NOT EXISTS trg_attendance_student_same_institute_update BEFORE UPDATE OF target_id, target_type, institute_id ON attendance
      WHEN lower(NEW.target_type) = 'student' AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.target_id AND s.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Attendance student must belong to the same institute'); END`,
    `DROP TRIGGER IF EXISTS trg_attendance_teacher_same_institute_update`,
    `CREATE TRIGGER IF NOT EXISTS trg_attendance_teacher_same_institute_update BEFORE UPDATE OF target_id, target_type, institute_id ON attendance
      WHEN lower(NEW.target_type) IN ('teacher','staff')
        AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.target_id AND t.institute_id = NEW.institute_id)
        AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.target_id AND u.institute_id = NEW.institute_id)
      BEGIN SELECT RAISE(ABORT, 'Attendance teacher/staff must belong to the same institute'); END`
  ];
  for (const sql of integrityTriggers) { try { await db.prepare(sql).run(); } catch (error) { throw new Error(`Database integrity trigger migration failed: ${error?.message || error}`); } }
  try {
    const addonCnt = await db.prepare('SELECT COUNT(*) as c FROM addon_catalog').first();
    if (!addonCnt || Number(addonCnt.c) === 0) {
      const seedAddons = [
        ['sms', 'SMS & WhatsApp Gateway', 'এসএমএস ও WhatsApp গেটওয়ে', 'Send bulk attendance, fee due & result SMS via BulkSMSBD or GreenWeb.', 'হাজিরা, বকেয়া ফি ও ফলাফলের বাল্ক SMS পাঠান BulkSMSBD বা GreenWeb দিয়ে।', 'communication', 'monthly', 500, 0, 0, 1],
        ['admission', 'Online Admission Portal', 'অনলাইন ভর্তি পোর্টাল', 'Accept online student admission forms with auto-approval into Student Registry.', 'ওয়েবসাইট থেকে অনলাইন ভর্তি আবেদন গ্রহণ ও ১ ক্লিকে অ্যাপ্রুভ করুন।', 'academic', 'monthly', 600, 0, 0, 2],
        ['payroll', 'Accounting & Bulk Payroll', 'অ্যাকাউন্টিং ও বাল্ক পেরোল', 'Automated teacher salary generation, payslips, and full expense accounting.', 'শিক্ষকদের অটো বেতন শিট, পে-স্লিপ ও আয়-ব্যয়ের সম্পূর্ণ হিসাব।', 'finance', 'monthly', 700, 0, 0, 3],
        ['integration', 'API Integration & Custom Domain', 'API ইন্টিগ্রেশন ও কাস্টম ডোমেইন', 'Embed live notices/results on your own website and connect custom domain (domain registration fee separate).', 'নিজস্ব ওয়েবসাইটে লাইভ নোটিশ/রেজাল্ট এমবেড ও কাস্টম ডোমেইন সংযোগ (ডোমেইন ফি আলাদা)।', 'integration', 'monthly', 1200, 0, 0, 4],
        ['biometric_kiosk', 'Biometric / QR Gate Kiosk Pro', 'বায়োমেট্রিক ও QR গেট কিয়স্ক প্রো', 'Connect ZKTeco biometric devices & continuous QR/Face gate attendance.', 'ZKTeco বায়োমেট্রিক ডিভাইস এবং অটো QR/ফেস গেট হাজিরা সংযোগ।', 'attendance', 'monthly', 800, 0, 0, 5],
        ['extra_students_250', 'Extra +250 Students Quota', 'অতিরিক্ত +২৫০ শিক্ষার্থী কোটা', 'Increase your active plan student limit by 250 additional students.', 'প্যাকেজ আপগ্রেড ছাড়াই অতিরিক্ত ২৫০ জন শিক্ষার্থী যুক্ত করার সুবিধা।', 'quota', 'monthly', 400, 250, 0, 6],
        ['extra_teachers_25', 'Extra +25 Teachers Quota', 'অতিরিক্ত +২৫ শিক্ষক/স্টাফ কোটা', 'Increase your active plan teacher & staff limit by 25 additional slots.', 'প্যাকেজ আপগ্রেড ছাড়াই অতিরিক্ত ২৫ জন শিক্ষক ও স্টাফ যুক্ত করুন।', 'quota', 'monthly', 300, 0, 25, 7],
        ['white_label', 'White-Label Branding', 'হোয়াইট-লেবেল ব্র্যান্ডিং', 'Remove Institute360 footer watermark from printable PDFs, receipts & microsite.', 'প্রিন্ট রসিদ, সার্টিফিকেট ও মাইক্রোসাইট থেকে Institute360 ওয়াটারমার্ক সরান।', 'branding', 'one_time', 2500, 0, 0, 8]
      ];
      for (const a of seedAddons) {
        await db.prepare(`INSERT OR IGNORE INTO addon_catalog (feature_key, name_en, name_bn, description_en, description_bn, category, billing_type, price_bdt, quota_students, quota_teachers, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(...a).run();
      }
    }
    // v157: Ensure new commercial add-ons exist on existing live DBs too
    const v157Addons = [
      ['custom_forms', 'Board Registration & Custom Forms Pro', 'বোর্ড রেজিস্ট্রেশন ও কাস্টম ফর্ম প্রো', 'SSC/Dakhil/HSC/Alim/Fazil forms, Excel-to-Form auto-builder, exact board photo auto-crop & bulk photos ZIP.', 'SSC/দাখিল/HSC/আলিম/ফাযিল ফর্ম, Excel অটো-বিল্ডার, বোর্ড ফটো অটো-ক্রপ ও বাল্ক ফটো ZIP।', 'academic', 'monthly', 500, 0, 0, 9],
      ['extra_students_500', 'Extra +500 Students Quota', 'অতিরিক্ত +৫০০ শিক্ষার্থী কোটা', 'Increase your active plan student limit by 500 additional students without upgrading tiers.', 'প্যাকেজ আপগ্রেড ছাড়াই অতিরিক্ত ৫০০ জন শিক্ষার্থী যুক্ত করার সুবিধা।', 'quota', 'monthly', 700, 500, 0, 10],
      ['onboarding_setup', 'Done-For-You Setup & Data Import', 'ফ্রি-ঝামেলা সেটআপ ও ডাটা ইম্পোর্ট', 'One-time full onboarding: Excel student import, logo & digital signature setup, and 30-min online staff training.', 'এককালীন সম্পূর্ণ সেটআপ: Excel থেকে সব শিক্ষার্থী ইম্পোর্ট, লোগো-স্বাক্ষর সেট ও ৩০ মিনিট অনলাইন ট্রেনিং।', 'branding', 'one_time', 2000, 0, 0, 11],
      ['custom_domain_setup', 'Custom Domain Connection Setup', 'কাস্টম ডোমেইন কানেকশন সেটআপ', 'We connect your own .edu.bd or .com domain with free SSL to your Institute360 portal (domain fee separate; free on Unlimited Pro).', 'আপনার নিজস্ব .edu.bd বা .com ডোমেইন ফ্রি SSL সহ পোর্টালে কানেক্ট করে দেওয়া হবে (ডোমেইন ফি আলাদা; Unlimited Pro-তে ফ্রি)।', 'integration', 'one_time', 1000, 0, 0, 12],
      ['website_bridge_setup', 'Website Iframe / PHP Bridge Setup', 'ওয়েবসাইট ইন্টিগ্রেশন ও PHP ব্রিজ সেটআপ', 'We embed live Notices, Results & Online Admission directly into your existing WordPress or cPanel website.', 'আপনার বর্তমান WordPress বা cPanel ওয়েবসাইটে লাইভ নোটিশ, রেজাল্ট ও অনলাইন ভর্তি ফর্ম বসিয়ে দেওয়া হবে।', 'integration', 'one_time', 1500, 0, 0, 13],
      ['biometric_remote_setup', 'Biometric Device Remote Setup', 'বায়োমেট্রিক মেশিন রিমোট সেটআপ', 'Remote AnyDesk setup to link your campus ZKTeco / fingerprint attendance device with Institute360 cloud.', 'AnyDesk-এর মাধ্যমে আপনার ক্যাম্পাসের ZKTeco / ফিঙ্গারপ্রিন্ট হাজিরা মেশিন লাইভ ক্লাউডে সংযোগ করে দেওয়া হবে।', 'attendance', 'one_time', 1500, 0, 0, 14],
      ['extra_students_100', 'Extra +100 Students Quota', 'অতিরিক্ত +১০০ শিক্ষার্থী কোটা', 'Increase your active plan student limit by 100 additional students without upgrading tiers.', 'প্যাকেজ আপগ্রেড ছাড়াই অতিরিক্ত ১০০ জন শিক্ষার্থী যুক্ত করার সুবিধা।', 'quota', 'monthly', 300, 100, 0, 6],
      ['multi_branch', 'Multi-Branch (+3 Extra Branches)', 'মাল্টি-ব্রাঞ্চ (+৩টি অতিরিক্ত শাখা)', 'Add +3 extra campus branches with isolated accounts, shared org quota, and 1-click branch switching (available on Standard & Pro).', 'আলাদা +৩টি ক্যাম্পাস/শাখা, শেয়ার্ড কোটা এবং ১ ক্লিকে সব শাখায় সুইচ করার সুবিধা (Standard ও Pro-তে চালু)।', 'academic', 'monthly', 1000, 0, 0, 15]
    ];
    for (const a of v157Addons) {
      await db.prepare(`INSERT OR IGNORE INTO addon_catalog (feature_key, name_en, name_bn, description_en, description_bn, category, billing_type, price_bdt, quota_students, quota_teachers, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(...a).run();
    }
    await db.prepare(`UPDATE addon_catalog SET description_en='Embed live notices/results on your own website and connect custom domain (domain registration fee separate).', description_bn='নিজস্ব ওয়েবসাইটে লাইভ নোটিশ/রেজাল্ট এমবেড ও কাস্টম ডোমেইন সংযোগ (ডোমেইন ফি আলাদা)।' WHERE feature_key='integration'`).run();
    // v184: One-time pricing sync guard so future schema bumps never overwrite Super Admin edits
    const planCnt = await db.prepare('SELECT COUNT(*) as c FROM plans').first();
    if (planCnt && Number(planCnt.c) > 0) {
      await db.prepare(`INSERT OR IGNORE INTO plans (code, name_en, name_bn, price_monthly, price_yearly, max_students, max_teachers, features_en, features_bn, sort_order) VALUES ('mini', 'Lite / Maktab', 'লাইট / মক্তব (Lite)', 499, 4990, 150, 15, 'Up to 150 Students & 15 Teachers|QR Attendance & Absent WhatsApp Alerts|Fees, Due List & Orphan/Lillah Waiver|30-Para Hifz & 3-Day Sabak Tracker|Donations + Annual PDF & Parent Portal|Basic Marksheets & Homework', 'সর্বোচ্চ ১৫০ শিক্ষার্থী ও ১৫ শিক্ষক|QR হাজিরা ও অনুপস্থিত WhatsApp অ্যালার্ট|ফি, বকেয়া তালিকা ও এতিম/বৃত্তি মওকুফ|৩০-পারা হিফজ ও ৩-দিন সবক অ্যালার্ট|অনুদান + বার্ষিক PDF ও অভিভাবক পোর্টাল|বেসিক মার্কশিট ও হোমওয়ার্ক', 1)`).run();
      const plansV183Done = await db.prepare("SELECT value FROM settings WHERE key = 'plans_v183_synced'").first();
      if (!plansV183Done) {
        await db.prepare(`UPDATE plans SET name_en='Lite / Maktab', name_bn='লাইট / মক্তব (Lite)', price_monthly=499, price_yearly=4990, max_students=150, max_teachers=15, sort_order=1, features_en='Up to 150 Students & 15 Teachers|QR Attendance & Absent WhatsApp Alerts|Fees, Due List & Orphan/Lillah Waiver|30-Para Hifz & 3-Day Sabak Tracker|Donations + Annual PDF & Parent Portal|Basic Marksheets & Homework', features_bn='সর্বোচ্চ ১৫০ শিক্ষার্থী ও ১৫ শিক্ষক|QR হাজিরা ও অনুপস্থিত WhatsApp অ্যালার্ট|ফি, বকেয়া তালিকা ও এতিম/বৃত্তি মওকুফ|৩০-পারা হিফজ ও ৩-দিন সবক অ্যালার্ট|অনুদান + বার্ষিক PDF ও অভিভাবক পোর্টাল|বেসিক মার্কশিট ও হোমওয়ার্ক' WHERE code='mini'`).run();
        await db.prepare(`UPDATE plans SET name_en='Starter', name_bn='স্টার্টার (Starter)', price_monthly=1000, price_yearly=10000, max_students=400, max_teachers=40, sort_order=2, features_en='Everything in Lite + 400 Students & 40 Teachers|CR80 ID Cards & A5 Admit Cards|NCTB 4th Subject Bonus GPA Marksheets|Role-Based Separate Digital Signatures|1-Click Bulk Monthly Fee Generator|Exam Result WhatsApp Broadcast & TC/Cert', features_bn='Lite-এর সব + ৪০০ শিক্ষার্থী ও ৪০ শিক্ষক|CR80 আইডি কার্ড ও A5 অ্যাডমিট কার্ড|NCTB ৪র্থ বিষয় বোনাস GPA মার্কশিট|কাগজপত্রভিত্তিক আলাদা ডিজিটাল স্বাক্ষর|১-ক্লিকে মাসিক ফি বিল জেনারেটর|রেজাল্ট WhatsApp ব্রডকাস্ট ও TC/প্রশংসাপত্র' WHERE code='starter'`).run();
        await db.prepare(`UPDATE plans SET name_en='Standard', name_bn='স্ট্যান্ডার্ড (Standard)', price_monthly=2500, price_yearly=25000, max_students=1000, max_teachers=100, sort_order=3, features_en='Everything in Starter + 1,000 Students & 100 Teachers|Accounting & Bulk Teacher Payroll|Online Admission & Guardian Portal|Board Reg Forms (Excel Auto-Builder + Photo Crop)|Principal Handover & Tenure History|SMS Gateway & Cloud Backup Snapshots', features_bn='Starter-এর সব + ১,০০০ শিক্ষার্থী ও ১০০ শিক্ষক|অ্যাকাউন্টিং ও বাল্ক শিক্ষক বেতন-বোনাস|অনলাইন ভর্তি ও অভিভাবক পোর্টাল|বোর্ড রেজিস্ট্রেশন ফর্ম (Excel + ফটো ক্রপ + ZIP)|প্রতিষ্ঠান প্রধান হ্যান্ডওভার ও ইতিহাস|SMS গেটওয়ে ও ক্লাউড ব্যাকআপ স্ন্যাপশট' WHERE code='standard'`).run();
        await db.prepare(`UPDATE plans SET name_en='Unlimited Pro', name_bn='আনলিমিটেড প্রো (Pro)', price_monthly=5000, price_yearly=50000, max_students=10000, max_teachers=500, sort_order=4, features_en='Everything in Standard + 10,000 Students & 500 Teachers|Multi-Branch Management (3 Branches Included)|Biometric / RFID Cloud-Push & QR Gate Kiosk|Custom Domain Support (Domain fee separate) & API Bridge|24/7 Priority WhatsApp & Phone Support', features_bn='Standard-এর সব + ১০,০০০ শিক্ষার্থী ও ৫০০ শিক্ষক|মাল্টি-ব্রাঞ্চ ব্যবস্থাপনা (৩টি শাখা অন্তর্ভুক্ত)|বায়োমেট্রিক / RFID ক্লাউড-পুশ ও QR কিয়স্ক|নিজস্ব ডোমেইন সংযোগ সুবিধা (ডোমেইন ফি আলাদা) ও API ব্রিজ|২৪/৭ প্রায়োরিটি WhatsApp ও ফোন সাপোর্ট' WHERE code='enterprise'`).run();
        await db.prepare(`UPDATE addon_catalog SET name_en='Multi-Branch (+3 Extra Branches)', name_bn='মাল্টি-ব্রাঞ্চ (+৩টি অতিরিক্ত শাখা)', description_en='Add +3 extra campus branches with isolated accounts, shared org quota, and 1-click branch switching (available on Standard & Pro).', description_bn='আলাদা +৩টি ক্যাম্পাস/শাখা, শেয়ার্ড কোটা এবং ১ ক্লিকে সব শাখায় সুইচ করার সুবিধা (Standard ও Pro-তে চালু)।' WHERE feature_key='multi_branch'`).run();
        await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('plans_v183_synced', '1')").run();
      }
    }
    await db.prepare(`INSERT OR IGNORE INTO addon_catalog (feature_key, name_en, name_bn, description_en, description_bn, category, billing_type, price_bdt, quota_students, quota_teachers, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind('custom_forms', 'Custom Student Data & Board Reg Forms', 'কাস্টম স্টুডেন্ট ফর্ম (SSC/HSC/Alim/Fazil রেজিঃ)', 'Build custom forms to collect SSC, HSC, Alim, Fazil registration data & photos from students with CSV export & A4 PDF.', 'SSC, HSC, Alim, Fazil রেজিস্ট্রেশন বা যেকোনো প্রয়োজনে শিক্ষার্থীদের থেকে কাস্টম তথ্য ও ছবি সংগ্রহ, CSV এক্সপোর্ট ও A4 প্রিন্ট।', 'academic', 'monthly', 400, 0, 0, 9).run();
  } catch {}
  try { await db.prepare("INSERT OR IGNORE INTO schema_migrations (version) VALUES ('v101_enterprise_5phase')").run(); } catch {}

  const existingPlans = await db.prepare('SELECT COUNT(*) as c FROM plans').first();
  if (!existingPlans || existingPlans.c === 0) {
    await seedInitialData(db, env);
    try { await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('plans_v183_synced', '1')").run(); } catch {}
  }
  try {
    // Legacy plans_v86_synced removed in v183 so new 4-tier quotas stay intact.
    await db.prepare("UPDATE settings SET value = '+8801935149079' WHERE key = 'support_whatsapp' AND (value = '+8801700000000' OR value = '01700000000' OR value = '')").run();
  } catch {}
  // Disable legacy shared demo accounts by default, including accounts seeded by older releases.
  if (env.DEMO_LOGIN_ENABLED === 'true') {
    await db.prepare("UPDATE users SET status = 'active' WHERE lower(email) IN ('school@demo.com','alia@demo.com','qawmi@demo.com')").run();
  } else {
    await db.prepare("UPDATE users SET status = 'suspended' WHERE lower(email) IN ('school@demo.com','alia@demo.com','qawmi@demo.com')").run();
  }

  // Deployment-controlled Super Admin bootstrap/reset. Set these as Worker secrets.
  if (env.SUPERADMIN_EMAIL && env.SUPERADMIN_PASSWORD) {
    const adminEmail = String(env.SUPERADMIN_EMAIL).trim().toLowerCase();
    const adminPassword = String(env.SUPERADMIN_PASSWORD).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || adminPassword.length < 12) {
      throw new Error('Invalid SUPERADMIN_EMAIL or SUPERADMIN_PASSWORD (minimum 12 characters).');
    }
    const admin = await db.prepare("SELECT id, password_hash FROM users WHERE role = 'superadmin' ORDER BY id LIMIT 1").first();
    const emailOwner = await db.prepare('SELECT id FROM users WHERE lower(email) = ?').bind(adminEmail).first();
    if (emailOwner && (!admin || Number(emailOwner.id) !== Number(admin.id))) throw new Error('SUPERADMIN_EMAIL is already assigned to another user. Choose a unique email.');
    if (admin) {
      const alreadyMatches = await verifyPassword(adminPassword, admin.password_hash);
      if (!alreadyMatches) {
        const newHash = await hashPassword(adminPassword);
        await db.prepare("UPDATE users SET email = ?, password_hash = ?, status = 'active' WHERE id = ?").bind(adminEmail, newHash, admin.id).run();
      } else {
        await db.prepare("UPDATE users SET email = ?, status = 'active' WHERE id = ?").bind(adminEmail, admin.id).run();
      }
    } else {
      const newHash = await hashPassword(adminPassword);
      await db.prepare("INSERT INTO users (institute_id, role, name, email, phone, password_hash, status) VALUES (NULL, 'superadmin', 'Institute360 Super Admin', ?, '', ?, 'active')").bind(adminEmail, newHash).run();
    }
  }
  // v151: Partial UNIQUE indexes to prevent duplicate receipt_no, student_uid, emp_code per institute
  const uniqIndexes = [
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_fees_inst_receipt_uniq ON fees(institute_id, receipt_no) WHERE receipt_no IS NOT NULL AND trim(receipt_no) != ''`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_students_inst_uid_uniq ON students(institute_id, student_uid) WHERE student_uid IS NOT NULL AND trim(student_uid) != ''`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_inst_emp_uniq ON teachers(institute_id, emp_code) WHERE emp_code IS NOT NULL AND trim(emp_code) != ''`,
    `CREATE INDEX IF NOT EXISTS idx_institutes_referred_by ON institutes(referred_by)`
  ];
  for (const idxSql of uniqIndexes) {
    try { await db.prepare(idxSql).run(); } catch {}
  }
  try { await db.prepare('INSERT OR IGNORE INTO schema_migrations (version) VALUES (?)').bind(CURRENT_SCHEMA_VERSION).run(); } catch {}
  dbReady = true;
}

async function seedInitialData(db, env = {}) {
  const today = todayISO();
  const nextYear = addDaysISO(today, 365);
  const nextMonth = addDaysISO(today, 30);

  await db.prepare(`INSERT INTO plans (code, name_en, name_bn, price_monthly, price_yearly, max_students, max_teachers, features_en, features_bn, sort_order) VALUES
    ('mini', 'Lite / Maktab', 'লাইট / মক্তব (Lite)', 499, 4990, 150, 15, 'Up to 150 Students & 15 Teachers|QR Attendance & Absent WhatsApp Alerts|Fees, Due List & Orphan/Lillah Waiver|30-Para Hifz & 3-Day Sabak Tracker|Donations + Annual PDF & Parent Portal|Basic Marksheets & Homework', 'সর্বোচ্চ ১৫০ শিক্ষার্থী ও ১৫ শিক্ষক|QR হাজিরা ও অনুপস্থিত WhatsApp অ্যালার্ট|ফি, বকেয়া তালিকা ও এতিম/বৃত্তি মওকুফ|৩০-পারা হিফজ ও ৩-দিন সবক অ্যালার্ট|অনুদান + বার্ষিক PDF ও অভিভাবক পোর্টাল|বেসিক মার্কশিট ও হোমওয়ার্ক', 1),
    ('starter', 'Starter', 'স্টার্টার (Starter)', 1000, 10000, 400, 40, 'Everything in Lite + 400 Students & 40 Teachers|CR80 ID Cards & A5 Admit Cards|NCTB 4th Subject Bonus GPA Marksheets|Role-Based Separate Digital Signatures|1-Click Bulk Monthly Fee Generator|Exam Result WhatsApp Broadcast & TC/Cert', 'Lite-এর সব + ৪০০ শিক্ষার্থী ও ৪০ শিক্ষক|CR80 আইডি কার্ড ও A5 অ্যাডমিট কার্ড|NCTB ৪র্থ বিষয় বোনাস GPA মার্কশিট|কাগজপত্রভিত্তিক আলাদা ডিজিটাল স্বাক্ষর|১-ক্লিকে মাসিক ফি বিল জেনারেটর|রেজাল্ট WhatsApp ব্রডকাস্ট ও TC/প্রশংসাপত্র', 2),
    ('standard', 'Standard', 'স্ট্যান্ডার্ড (Standard)', 2500, 25000, 1000, 100, 'Everything in Starter + 1,000 Students & 100 Teachers|Accounting & Bulk Teacher Payroll|Online Admission & Guardian Portal|Board Reg Forms (Excel Auto-Builder + Photo Crop)|Principal Handover & Tenure History|SMS Gateway & Cloud Backup Snapshots', 'Starter-এর সব + ১,০০০ শিক্ষার্থী ও ১০০ শিক্ষক|অ্যাকাউন্টিং ও বাল্ক শিক্ষক বেতন-বোনাস|অনলাইন ভর্তি ও অভিভাবক পোর্টাল|বোর্ড রেজিস্ট্রেশন ফর্ম (Excel + ফটো ক্রপ + ZIP)|প্রতিষ্ঠান প্রধান হ্যান্ডওভার ও ইতিহাস|SMS গেটওয়ে ও ক্লাউড ব্যাকআপ স্ন্যাপশট', 3),
    ('enterprise', 'Unlimited Pro', 'আনলিমিটেড প্রো (Pro)', 5000, 50000, 10000, 500, 'Everything in Standard + 10,000 Students & 500 Teachers|Multi-Branch Management (3 Branches Included)|Biometric / RFID Cloud-Push & QR Gate Kiosk|Custom Domain Support (Domain fee separate) & API Bridge|24/7 Priority WhatsApp & Phone Support', 'Standard-এর সব + ১০,০০০ শিক্ষার্থী ও ৫০০ শিক্ষক|মাল্টি-ব্রাঞ্চ ব্যবস্থাপনা (৩টি শাখা অন্তর্ভুক্ত)|বায়োমেট্রিক / RFID ক্লাউড-পুশ ও QR কিয়স্ক|নিজস্ব ডোমেইন সংযোগ সুবিধা (ডোমেইন ফি আলাদা) ও API ব্রিজ|২৪/৭ প্রায়োরিটি WhatsApp ও ফোন সাপোর্ট', 4)`).run();

  const defaultSettings = [
    ['brand_name', 'Institute360'],
    ['primary_domain', 'https://app.inst360.workers.dev'],
    ['bkash_number', '01700-000000 (Personal / Merchant)'],
    ['nagad_number', '01800-000000 (Personal)'],
    ['rocket_number', '01900-000000'],
    ['bank_info', 'Islami Bank Bangladesh PLC — A/C: 2050-000000000'],
    ['support_whatsapp', '+8801935149079'],
    ['support_email', 'support@institute360.com'],
    ['demo_video_url', ''],
    ['client_testimonial', ''],
    ['trial_days', '14'],
    ['online_charge_percent', '1.5']
  ];
  for (const [k, v] of defaultSettings) {
    await db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(k, v).run();
  }

  // Create the first Super Admin only from deployment secrets; never ship a default credential.
  if (env.SUPERADMIN_EMAIL && env.SUPERADMIN_PASSWORD) {
    const email = String(env.SUPERADMIN_EMAIL).trim().toLowerCase();
    const password = String(env.SUPERADMIN_PASSWORD);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12) throw new Error('SUPERADMIN_EMAIL must be valid and SUPERADMIN_PASSWORD must be at least 12 characters.');
    const existingAdmin = await db.prepare("SELECT id FROM users WHERE role = 'superadmin' LIMIT 1").first();
    if (!existingAdmin) {
      const superHash = await hashPassword(password);
      await db.prepare("INSERT INTO users (institute_id, role, name, email, phone, password_hash, status) VALUES (NULL, 'superadmin', 'Institute360 Super Admin', ?, '', ?, 'active')").bind(email, superHash).run();
    }
  }

  // Demo tenants and shared demo credentials are opt-in only; never seed them in production by default.
  if (env.DEMO_LOGIN_ENABLED === 'true') {
    const demoInsts = [
      {
        code: 'SCH101', name_en: 'Chattogram Model High School', name_bn: 'চট্টগ্রাম মডেল হাই স্কুল',
        type: 'school', eiin: '104521', phone: '01811223344', email: 'school@demo.com',
        address: 'Agrabad, Chattogram', division: 'Chattogram', principal_name: 'Md. Kamrul Hasan',
        principal_title: 'Headmaster', principal_speech: 'Welcome to Chattogram Model High School. We blend digital education with strong discipline.',
        plan_id: 2, billing_cycle: 'yearly', status: 'active', start: today, end: nextYear,
        api_key: genApiKey(), custom_domain: 'portal.ctgmodelschool.edu.bd'
      },
      {
        code: 'ALI202', name_en: 'Baitul Hikmah Alia Madrasha', name_bn: 'বায়তুল হিকমাহ আলিয়া মাদরাসা',
        type: 'alia', eiin: '108834', phone: '01711223344', email: 'alia@demo.com',
        address: 'Muradpur, Chattogram', division: 'Chattogram', principal_name: 'Maulana Abdul Karim',
        principal_title: 'Principal (অধ্যক্ষ)', principal_speech: 'দ্বীনি ও আধুনিক শিক্ষার সমন্বয়ে আদর্শ মানুষ গড়ার প্রত্যয়ে আমাদের পথচলা।',
        plan_id: 2, billing_cycle: 'monthly', status: 'active', start: today, end: nextMonth,
        api_key: genApiKey(), custom_domain: ''
      },
      {
        code: 'QWM303', name_en: 'Jamia Darul Quran Hifz & Qawmi Madrasha', name_bn: 'জামিয়া দারুল কুরআন হিফজ ও কওমি মাদরাসা',
        type: 'qawmi', eiin: 'QWM-303', phone: '01911223344', email: 'qawmi@demo.com',
        address: 'Hathazari, Chattogram', division: 'Chattogram', principal_name: 'Mufti Abdur Rahman',
        principal_title: 'Muhtamim (মুহতামিম)', principal_speech: 'পবিত্র কুরআন ও সুন্নাহর আলোকে হাফেজ ও আলেম তৈরির বিশ্বস্ত প্রতিষ্ঠান।',
        plan_id: 3, billing_cycle: 'yearly', status: 'active', start: today, end: nextYear,
        api_key: genApiKey(), custom_domain: 'jamia.darulquran.org'
      }
    ];

    const demoHash = await hashPassword('demo123');
    for (const inst of demoInsts) {
      const res = await db.prepare(`INSERT INTO institutes (code, name_en, name_bn, type, eiin, phone, email, address, division, principal_name, principal_title, principal_speech, plan_id, billing_cycle, status, subscription_start, subscription_end, api_key, allowed_domains, integration_enabled, custom_domain) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '*', 1, ?)`)
        .bind(inst.code, inst.name_en, inst.name_bn, inst.type, inst.eiin, inst.phone, inst.email, inst.address, inst.division, inst.principal_name, inst.principal_title, inst.principal_speech, inst.plan_id, inst.billing_cycle, inst.status, inst.start, inst.end, inst.api_key, inst.custom_domain).run();
      const instId = res.meta.last_row_id;

      await db.prepare(`INSERT INTO users (institute_id, role, name, email, phone, password_hash) VALUES (?, 'admin', ?, ?, ?, ?)`)
        .bind(instId, inst.principal_name, inst.email, inst.phone, demoHash).run();

      if (inst.type === 'school') {
        const s1 = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee) VALUES (?, 'SCH-2026-001', 'Tanvir Ahmed', 'Rafiqul Islam', '01712000111', 'Class 10', 'Science', '01', 'Male', 'B+', ?, 1500)`).bind(instId, today).run();
        const s2 = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee) VALUES (?, 'SCH-2026-002', 'Nusrat Jahan', 'Mahmudul Haque', '01812000222', 'Class 10', 'Science', '02', 'Female', 'O+', ?, 1500)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'T-001', 'Farhana Yasmin', 'Senior Teacher', 'Mathematics', '01755001122', 24000, ?)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1001', ?, 'tuition', 'November 2026', 1500, 1500, 0, 'bKash', 'paid', ?)`).bind(instId, s1.meta.last_row_id, today).run();
        await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1002', ?, 'tuition', 'November 2026', 1500, 1000, 500, 'Cash', 'partial', ?)`).bind(instId, s2.meta.last_row_id, today).run();
        const ex = await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, term, academic_year, class_name, start_date) VALUES (?, 'Annual Examination 2026', 'বার্ষিক পরীক্ষা ২০২৬', 'Annual', '2026', 'Class 10', ?)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa) VALUES (?, ?, ?, 'Mathematics', 100, 88, 'A+', 5.0), (?, ?, ?, 'English', 100, 82, 'A+', 5.0), (?, ?, ?, 'Physics', 100, 76, 'A', 4.0)`).bind(instId, ex.meta.last_row_id, s1.meta.last_row_id, instId, ex.meta.last_row_id, s1.meta.last_row_id, instId, ex.meta.last_row_id, s1.meta.last_row_id).run();
        await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, 'Annual Exam Schedule Published', 'Annual Examination for Class 6 to Class 10 will begin on December 1, 2026. Collect admit cards from the office.', 'all', ?, 1)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO routines (institute_id, class_name, day_name, period_no, time_slot, subject, teacher_name, room_no) VALUES (?, 'Class 10', 'Sunday', 1, '09:00 - 09:45', 'Mathematics', 'Farhana Yasmin', 'Room 201')`).bind(instId).run();
        await db.prepare(`INSERT INTO online_admissions (institute_id, applicant_name, father_name, guardian_phone, class_name, boarding_type, previous_school, address, source_domain, status) VALUES (?, 'Sadia Afrin', 'Md. Jahangir Alam', '01799887766', 'Class 6', 'day', 'Agrabad Primary School', 'Halishahar, Chattogram', 'ctgmodelschool.edu.bd (Embedded Form)', 'pending')`).bind(instId).run();
      } else if (inst.type === 'alia') {
        const s1 = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee) VALUES (?, 'ALI-2026-001', 'Mahfuzur Rahman', 'Hafez Nurul Amin', '01713000333', 'Dakhil 10', 'General', '01', 'Male', 'A+', ?, 1000)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'T-101', 'Maulana Shariful Islam', 'Muhaddith / Lecturer', 'Quran & Hadith', '01855003344', 20000, ?)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-2001', ?, 'tuition', 'November 2026', 1000, 1000, 0, 'Nagad', 'paid', ?)`).bind(instId, s1.meta.last_row_id, today).run();
        await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, 'DON-201', 'Alhaj Abdul Malek', '01711998877', 'lillah', 15000, 'Bank', ?, 'Monthly Lillah Boarding Support')`).bind(instId, today).run();
        const ex = await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, term, academic_year, class_name, start_date) VALUES (?, 'Dakhil Test Exam 2026', 'দাখিল নির্বাচনী পরীক্ষা ২০২৬', 'Test', '2026', 'Dakhil 10', ?)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa) VALUES (?, ?, ?, 'Quran Majid', 100, 91, 'A+', 5.0), (?, ?, ?, 'Arabic 1st Paper', 100, 84, 'A+', 5.0)`).bind(instId, ex.meta.last_row_id, s1.meta.last_row_id, instId, ex.meta.last_row_id, s1.meta.last_row_id).run();
        await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, 'দাখিল ফরম পূরণ নোটিশ', 'সকল দাখিল পরীক্ষার্থীদের আগামী সপ্তাহের মধ্যে অফিস কক্ষে যোগাযোগ করার জন্য অনুরোধ করা হলো।', 'all', ?, 1)`).bind(instId, today).run();
      } else {
        const s1 = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee, boarding_type) VALUES (?, 'QWM-2026-001', 'Abdullah Al Mamun', 'Md. Solaiman', '01914000444', 'Hifz Department', 'Group A', '01', 'Male', 'O+', ?, 2500, 'residential')`).bind(instId, today).run();
        await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'U-001', 'Hafez Qari Obaidullah', 'Hifz Ustad', 'Hifzul Quran', '01955006677', 18000, ?)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO hifz_progress (institute_id, student_id, record_date, current_para, sabak, sabki, amokhta, quality, teacher_note) VALUES (?, ?, ?, 14, 'Surah Al-Hijr (1-30)', 'Para 13 (Full)', 'Para 10-12 Revision', 'excellent', 'Tajweed and memorization very strong')`).bind(instId, s1.meta.last_row_id, today).run();
        await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3001', ?, 'boarding', 'November 2026', 2500, 2500, 0, 'Cash', 'paid', ?)`).bind(instId, s1.meta.last_row_id, today).run();
        await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, 'DON-301', 'Haji Nur Mohammad', '01819001122', 'zakat', 25000, 'bKash', ?, 'Zakat fund for orphan students')`).bind(instId, today).run();
        await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, 'হিফজ বিভাগের মাসিক শুনানি', 'আগামী বৃহস্পতিবার সকাল ৯টায় হিফজ বিভাগের মাসিক পারা শুনানি অনুষ্ঠিত হবে।', 'all', ?, 1)`).bind(instId, today).run();
        await db.prepare(`INSERT INTO online_admissions (institute_id, applicant_name, father_name, guardian_phone, class_name, boarding_type, previous_school, address, source_domain, status) VALUES (?, 'Muhammad Anas', 'Hafez Belal Uddin', '01811229900', 'Hifz Department', 'residential', 'Noorani Maktab', 'Hathazari, Chattogram', 'jamia.darulquran.org (PHP Bridge)', 'pending')`).bind(instId).run();
      }

      // Demo institutes no longer seed legacy subscription_payments so Super Admin ledger stays clean pre-sale
    }
  }
}

async function getAuthUser(request, env) {
  // v163: browser sessions are cookie-only. Never accept JWTs from localStorage/Bearer headers.
  const cookies = parseCookies(request);
  const token = cookies.i360_session || '';
  const viaCookie = Boolean(token);
  if (!token) return null;
  const payload = await verifyToken(token, env.JWT_SECRET);
  if (!payload || !payload.uid) return null;
  const user = await env.DB.prepare('SELECT id, institute_id, role, sa_role, access_expires_at, name, email, phone, staff_uid, designation, assigned_class, last_login_at, login_count, status FROM users WHERE id = ?').bind(payload.uid).first();
  if (!user || user.status !== 'active') return null;
  if (user.access_expires_at && String(user.access_expires_at).trim()) {
    const expMs = Date.parse(user.access_expires_at);
    if (Number.isFinite(expMs) && Date.now() > expMs) return null;
  }
  user.home_institute_id = user.institute_id;
  if (user.role === 'admin' && payload.active_inst_id && Number(payload.active_inst_id) !== Number(user.institute_id)) {
    const homeInst = await env.DB.prepare('SELECT id, parent_institute_id FROM institutes WHERE id = ?').bind(user.institute_id).first();
    if (homeInst && !homeInst.parent_institute_id) {
      const validBranch = await env.DB.prepare("SELECT id FROM institutes WHERE id = ? AND (id = ? OR parent_institute_id = ?) AND status != 'suspended'").bind(Number(payload.active_inst_id), homeInst.id, homeInst.id).first();
      if (validBranch) user.institute_id = validBranch.id;
    }
  }
  user._viaCookie = viaCookie;
  return user;
}


async function runAutomaticSnapshot(db, env = {}) {
  await ensureDbInitialized(db, env);
  const tableRows = {};
  const failedTables = [];
  const tableNames = (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all()).results.map(x => x.name);
  let totalRows = 0;
  for (const table of tableNames) {
    if (table === 'auto_backups' || table.startsWith('_cf_') || table.startsWith('sqlite_') || !/^[a-zA-Z0-9_]+$/.test(table)) continue; // Skip internal Cloudflare D1 & snapshot tables.
    let rows = [];
    try {
      const columns = (await db.prepare(`PRAGMA table_info("${table}")`).all()).results;
      if (!columns.length) continue;
      let offset = 0;
      while (true) {
        const page = (await db.prepare(`SELECT * FROM "${table}" LIMIT 500 OFFSET ?`).bind(offset).all()).results || [];
        const safePage = page.map(row => {
          if (table === 'users') return { ...row, totp_secret: '', totp_backup_codes: '' };
          if (table === 'institutes') return { ...row, sms_api_key: '', api_key: '' };
          if (table === 'partners') return { ...row, nid_doc_data: '' };
          if (table === 'settings' && /token|secret|passwd|password|webhook|api_key|api_url/i.test(String(row.key || ''))) {
            return { ...row, value: '[REDACTED_IN_BACKUP]' };
          }
          return row;
        });
        rows.push(...safePage);
        totalRows += page.length;
        if (page.length < 500) break;
        offset += 500;
      }
      tableRows[table] = rows;
    } catch (err) {
      failedTables.push(`${table} (${String(err?.message || err).slice(0, 80)})`);
    }
  }
  const institutes = tableRows.institutes || [];
  const studentsCount = (tableRows.students || []).length;
  const teachersCount = (tableRows.teachers || []).length;
  const feesTotal = (tableRows.fees || []).reduce((sum, row) => sum + Number(row.paid_amount || 0), 0);
  const incompleteSuffix = failedTables.length > 0 ? ` | INCOMPLETE (Failed Tables: ${failedTables.join(', ')})` : '';
  const summary = `Institutes: ${institutes.length} | Students: ${studentsCount} | Teachers: ${teachersCount} | Fees Paid: BDT ${feesTotal} | Tables: ${Object.keys(tableRows).length} | Rows: ${totalRows}${incompleteSuffix}`;
  const snapshot = { format: 'Institute360-D1-Snapshot', version: 2, backed_up_at: new Date().toISOString(), incomplete: failedTables.length > 0, failed_tables: failedTables, summary, tables: tableRows };
  const packed = await gzipJson(snapshot);
  const stored = await persistBackupPayload(env, packed);
  await db.prepare('INSERT INTO auto_backups (backup_date, summary_text, payload_json) VALUES (?, ?, ?)').bind(todayISO(), summary, JSON.stringify(stored)).run();
  // Keep the newest 14 snapshots and remove expired R2 objects when configured.
  const expiredBackups = (await db.prepare('SELECT id, payload_json FROM auto_backups WHERE id NOT IN (SELECT id FROM auto_backups ORDER BY id DESC LIMIT 14)').all()).results || [];
  for (const old of expiredBackups) {
    try {
      const pointer = JSON.parse(old.payload_json || '{}');
      if (pointer.encoding === 'r2-object' && env?.BACKUP_BUCKET?.delete) await env.BACKUP_BUCKET.delete(pointer.key);
    } catch {}
  }
  await db.prepare('DELETE FROM auto_backups WHERE id NOT IN (SELECT id FROM auto_backups ORDER BY id DESC LIMIT 14)').run();
  try { await db.prepare('DELETE FROM trash_bin WHERE expires_at < ?').bind(todayISO()).run(); } catch {}
  try { await db.prepare('DELETE FROM login_attempts WHERE locked_until > 0 AND locked_until < ?').bind(Math.floor(Date.now() / 1000)).run(); } catch {}
  let expiredCount = 0;
  try {
    const expRes = await db.prepare("UPDATE institutes SET status = 'expired' WHERE status IN ('active', 'trial') AND subscription_end != '' AND subscription_end < ?").bind(todayISO()).run();
    expiredCount = Number(expRes?.meta?.changes || 0);
  } catch {}
  try {
    const err24 = (await db.prepare("SELECT COUNT(*) as c FROM error_logs WHERE created_at >= datetime('now', '-1 day')").first())?.c || 0;
    const orphSt = (await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0;
    const expSoon = (await db.prepare("SELECT COUNT(*) as c FROM institutes WHERE status IN ('active','trial') AND subscription_end != '' AND subscription_end BETWEEN ? AND ?").bind(todayISO(), addDaysISO(todayISO(), 3)).first())?.c || 0;
    if (err24 > 0 || orphSt > 0 || expSoon > 0) {
      await sendOwnerAlert(db, 'Daily Auto Health & Issue Report', `Last 24h Errors: ${err24}\nOrphan Students: ${orphSt}\nInstitutes Expiring (<=3d): ${expSoon}\nAuto-Expired Today: ${expiredCount}`);
    }
  } catch {}
  if (env.DEMO_LOGIN_ENABLED === 'true') {
    try { await seedRichDemoData(db); } catch {}
  }
  if (failedTables.length > 0) {
    const failMsg = `Incomplete backup snapshot — skipped ${failedTables.length} table(s): ${failedTables.join('; ')}`.slice(0, 500);
    try { await db.prepare("INSERT INTO error_logs (path, method, message) VALUES ('/cron/backup', 'CRON', ?)").bind(failMsg).run(); } catch {}
    try { await sendOwnerAlert(db, 'WARNING: Incomplete Nightly Backup', `${failMsg}\nBacked up tables: ${Object.keys(tableRows).length} | Rows: ${totalRows}`); } catch {}
  }
  return { backup_date: todayISO(), summary: `${summary} | Auto-Expired: ${expiredCount}`, incomplete: failedTables.length > 0, failed_tables: failedTables, expired_count: expiredCount, backed_up_tables: Object.keys(tableRows).length, backed_up_rows: totalRows };
}

export default {
  async scheduled(event, env, ctx) {
    if (env.DB) {
      ctx.waitUntil((async () => {
        try {
          await runAutomaticSnapshot(env.DB, env);
        } catch (err) {
          const msg = String(err?.message || err).slice(0, 400);
          try { await env.DB.prepare("INSERT INTO error_logs (path, method, message) VALUES ('/cron/backup', 'CRON', ?)").bind(msg).run(); } catch {}
          try { await sendOwnerAlert(env.DB, 'CRITICAL: Nightly Backup Failed', `Backup snapshot error: ${msg}`); } catch {}
        }
      })());
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      if (path.startsWith('/api/v1/widget/')) {
        if (!env.DB) return jsonRes({ error: 'Database is not configured.' }, 500);
        try {
          await ensureDbInitialized(env.DB, env);
          const code = decodeURIComponent(path.replace('/api/v1/widget/', '').split('/')[0] || '').trim().toUpperCase();
          const origin = request.headers.get('Origin') || '';
          const inst = await env.DB.prepare('SELECT allowed_domains FROM institutes WHERE upper(code) = ?').bind(code).first();
          if (!inst || !origin || !isDomainAllowed(inst.allowed_domains, origin)) {
            return jsonRes({ error: 'Origin is not allowed for this institute integration.' }, 403);
          }
          const headers = new Headers(securityHeaders(true));
          headers.set('Access-Control-Allow-Origin', origin);
          headers.set('Access-Control-Allow-Headers', 'Content-Type, X-Institute-Key');
          headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          headers.set('Access-Control-Max-Age', '600');
          headers.set('Vary', 'Origin');
          return new Response(null, { status: 204, headers });
        } catch (err) {
          return jsonRes({ error: err?.message || 'CORS preflight failed.' }, 500);
        }
      }
      return new Response(null, { status: 204, headers: securityHeaders() });
    }
    if (path === '/robots.txt') return new Response('User-agent: *\nAllow: /\nSitemap: ' + url.origin + '/sitemap.xml\n', { headers: { 'Content-Type': 'text/plain' } });
    if (path === '/sitemap.xml') {
      const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url.origin}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url></urlset>`;
      return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
    }

    if (path.startsWith('/api/')) {
      if (!env.DB) return jsonRes({ error: 'Cloudflare D1 database binding (DB) is not configured yet.' }, 500);
      try {
        await ensureDbInitialized(env.DB, env);
        const apiResponse = await handleApi(request, env, url, path);
        if (path.startsWith('/api/v1/widget/')) {
          const origin = request.headers.get('Origin') || '';
          if (origin) {
            const code = decodeURIComponent(path.replace('/api/v1/widget/', '').split('/')[0] || '').trim().toUpperCase();
            const inst = await env.DB.prepare('SELECT allowed_domains FROM institutes WHERE upper(code) = ?').bind(code).first();
            if (inst && isDomainAllowed(inst.allowed_domains, origin)) {
              const headers = new Headers(apiResponse.headers);
              headers.set('Access-Control-Allow-Origin', origin);
              headers.set('Vary', 'Origin');
              return new Response(apiResponse.body, { status: apiResponse.status, statusText: apiResponse.statusText, headers });
            }
          }
        }
        return apiResponse;
      } catch (err) {
        try {
          const errMsg = String(err?.message || err).slice(0, 500);
          await env.DB.prepare("INSERT INTO error_logs (path, method, message) VALUES (?, ?, ?)").bind(path, request.method, errMsg).run();
          await notifyIssueAlert(env.DB, 'Server 500 Error Detected', `${request.method} ${path}\nError: ${errMsg.slice(0, 220)}`);
        } catch {}
        return jsonRes({ error: 'Internal server error. Please try again.' }, 500);
      }
    }

    if (env.ASSETS) {
      if (path === '/favicon.ico' || path.startsWith('/apple-touch-icon')) {
        const iconRes = await env.ASSETS.fetch(new Request(new URL('/favicon.png', url), request));
        const headers = new Headers(iconRes.headers);
        headers.set('Cache-Control', 'public, max-age=86400');
        return new Response(iconRes.body, { status: iconRes.status, headers });
      }
      if (path === '/site.webmanifest' || path === '/manifest.webmanifest') {
        const manRes = await env.ASSETS.fetch(new Request(new URL('/manifest.json', url), request));
        const headers = new Headers(manRes.headers);
        headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
        headers.set('Cache-Control', 'public, max-age=3600');
        return new Response(manRes.body, { status: manRes.status, headers });
      }
      const assetRes = await env.ASSETS.fetch(request);
      const isEmbed = Boolean(url.searchParams.get('embed'));
      if (assetRes.status === 404 && !path.includes('.')) {
        const idxRes = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
        const headers = new Headers(idxRes.headers);
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        for (const [k, v] of Object.entries(securityHeaders(isEmbed))) headers.set(k, v);
        return new Response(idxRes.body, { status: idxRes.status, headers });
      }
      if (path === '/' || path.endsWith('.html')) {
        const headers = new Headers(assetRes.headers);
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        for (const [k, v] of Object.entries(securityHeaders(isEmbed))) headers.set(k, v);
        return new Response(assetRes.body, { status: assetRes.status, headers });
      }
      return assetRes;
    }

    return new Response('Institute360 v2 API Running.', { status: 200 });
  }
};


async function seedRichDemoData(db) {
  const today = todayISO();
  const yesterday = addDaysISO(today, -1);
  const nextYear = addDaysISO(today, 365);
  const demoHash = await hashPassword('demo123');

  const demoSpecs = [
    {
      code: 'SCH101', name_en: 'Chattogram Model High School', name_bn: 'চট্টগ্রাম মডেল হাই স্কুল',
      type: 'school', eiin: '104521', phone: '01811223344', email: 'school@demo.com',
      address: 'Agrabad C/A, Chattogram', division: 'Chattogram', principal_name: 'Md. Kamrul Hasan',
      principal_title: 'Headmaster', principal_speech: 'Welcome to Chattogram Model High School. We blend digital education with strong discipline.',
      plan_id: 2, billing_cycle: 'yearly', api_key: genApiKey(), custom_domain: 'portal.ctgmodelschool.edu.bd',
      fee_payment_info: 'bKash Merchant: 01811-223344 | Nagad: 01811-223344'
    },
    {
      code: 'QWM303', name_en: 'Jamia Darul Quran Hifz & Qawmi Madrasha', name_bn: 'জামিয়া দারুল কুরআন হিফজ ও কওমি মাদরাসা',
      type: 'qawmi', eiin: 'QWM-303', phone: '01911223344', email: 'qawmi@demo.com',
      address: 'Hathazari, Chattogram', division: 'Chattogram', principal_name: 'Mufti Abdur Rahman',
      principal_title: 'Muhtamim (মুহতামিম)', principal_speech: 'পবিত্র কুরআন ও সুন্নাহর আলোকে হাফেজ ও আলেম তৈরির বিশ্বস্ত প্রতিষ্ঠান।',
      plan_id: 3, billing_cycle: 'yearly', api_key: genApiKey(), custom_domain: 'jamia.darulquran.org',
      fee_payment_info: 'bKash: 01911-223344 | Islami Bank A/C: 2050-303001'
    },
    {
      code: 'ALI202', name_en: 'Baitul Hikmah Alia Madrasha', name_bn: 'বায়তুল হিকমাহ আলিয়া মাদরাসা',
      type: 'alia', eiin: '108834', phone: '01711223344', email: 'alia@demo.com',
      address: 'Muradpur, Chattogram', division: 'Chattogram', principal_name: 'Maulana Abdul Karim',
      principal_title: 'Principal (অধ্যক্ষ)', principal_speech: 'দ্বীনি ও আধুনিক শিক্ষার সমন্বয়ে আদর্শ মানুষ গড়ার প্রত্যয়ে আমাদের পথচলা।',
      plan_id: 2, billing_cycle: 'monthly', api_key: genApiKey(), custom_domain: '',
      fee_payment_info: 'Nagad Merchant: 01711-223344'
    }
  ];

  for (const spec of demoSpecs) spec.api_key = genApiKey('i360_demo_');

  const childTables = [
    'students', 'teachers', 'attendance', 'fees', 'donations', 'exams', 'marks',
    'hifz_progress', 'payroll', 'expenses', 'notices', 'routines', 'homework',
    'online_admissions', 'boarding_rooms', 'library_books', 'transport_routes'
  ];

  const summary = {};
  for (const spec of demoSpecs) {
    let existing = await db.prepare('SELECT id FROM institutes WHERE code = ?').bind(spec.code).first();
    let instId;
    if (existing) {
      instId = existing.id;
      await db.prepare(`UPDATE institutes SET name_en=?, name_bn=?, type=?, eiin=?, phone=?, email=?, address=?, division=?, principal_name=?, principal_title=?, principal_speech=?, plan_id=?, billing_cycle=?, status='active', subscription_start=?, subscription_end=?, fee_payment_info=?, api_key=? WHERE id=?`)
        .bind(spec.name_en, spec.name_bn, spec.type, spec.eiin, spec.phone, spec.email, spec.address, spec.division, spec.principal_name, spec.principal_title, spec.principal_speech, spec.plan_id, spec.billing_cycle, today, nextYear, spec.fee_payment_info, spec.api_key, instId).run();
      for (const tbl of childTables) {
        await db.prepare(`DELETE FROM ${tbl} WHERE institute_id = ?`).bind(instId).run();
      }
    } else {
      const res = await db.prepare(`INSERT INTO institutes (code, name_en, name_bn, type, eiin, phone, email, address, division, principal_name, principal_title, principal_speech, plan_id, billing_cycle, status, subscription_start, subscription_end, api_key, allowed_domains, integration_enabled, custom_domain, fee_payment_info) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, '*', 1, ?, ?)`)
        .bind(spec.code, spec.name_en, spec.name_bn, spec.type, spec.eiin, spec.phone, spec.email, spec.address, spec.division, spec.principal_name, spec.principal_title, spec.principal_speech, spec.plan_id, spec.billing_cycle, today, nextYear, spec.api_key, spec.custom_domain, spec.fee_payment_info).run();
      instId = res.meta.last_row_id;
    }

    const existingUser = await db.prepare('SELECT id FROM users WHERE lower(email) = ?').bind(spec.email).first();
    if (existingUser) {
      await db.prepare(`UPDATE users SET institute_id=?, role='admin', name=?, phone=?, password_hash=?, status='active' WHERE id=?`)
        .bind(instId, spec.principal_name, spec.phone, demoHash, existingUser.id).run();
    } else {
      await db.prepare(`INSERT INTO users (institute_id, role, name, email, phone, password_hash, status) VALUES (?, 'admin', ?, ?, ?, ?, 'active')`)
        .bind(instId, spec.principal_name, spec.email, spec.phone, demoHash).run();
    }

    if (spec.type === 'school') {
      const stuData = [
        ['SCH-2026-001', 'Tanvir Ahmed', 'Rafiqul Islam', '01712000111', 'Class 10', 'Science', '01', 'Male', 'B+', 1500],
        ['SCH-2026-002', 'Nusrat Jahan', 'Mahmudul Haque', '01812000222', 'Class 10', 'Science', '02', 'Female', 'O+', 1500],
        ['SCH-2026-003', 'Rafi Hossain', 'Delwar Hossain', '01715000333', 'Class 10', 'Science', '03', 'Male', 'A+', 1500],
        ['SCH-2026-004', 'Sumaiya Akter', 'Nazrul Islam', '01916000444', 'Class 8', 'A', '01', 'Female', 'AB+', 1200],
        ['SCH-2026-005', 'Mahbub Alam', 'Shamsul Alam', '01817000555', 'Class 8', 'A', '02', 'Male', 'O+', 1200],
        ['SCH-2026-006', 'Nafisa Rahman', 'Mizanur Rahman', '01718000666', 'Class 6', 'A', '01', 'Female', 'B+', 1000]
      ];
      const sIds = [];
      for (const s of stuData) {
        const r = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(instId, s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], today, s[9]).run();
        sIds.push(r.meta.last_row_id);
      }

      const t1 = await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'T-001', 'Farhana Yasmin', 'Senior Teacher', 'Mathematics', '01755001122', 24000, ?)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'T-002', 'Kamrul Islam', 'Assistant Teacher', 'English', '01855002233', 20000, ?)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'T-003', 'Sabina Yeasmin', 'Assistant Teacher', 'Physics', '01955003344', 21000, ?)`).bind(instId, today).run();

      // Attendance for today & yesterday
      const attToday = ['present', 'present', 'late', 'present', 'absent', 'present'];
      const attYest = ['present', 'present', 'present', 'present', 'present', 'absent'];
      for (let i = 0; i < sIds.length; i++) {
        await db.prepare(`INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, 'student', ?, ?, ?, ?, ?)`).bind(instId, sIds[i], stuData[i][4], today, attToday[i], attToday[i] === 'late' ? 'Arrived 10m late' : '').run();
        await db.prepare(`INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, 'student', ?, ?, ?, ?, '')`).bind(instId, sIds[i], stuData[i][4], yesterday, attYest[i]).run();
      }

      // Fees: paid + multi-month overdue defaulters (1, 2, 3 months due)
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1001', ?, 'tuition', 'November 2026', 1500, 1500, 0, 'bKash', 'paid', ?)`).bind(instId, sIds[0], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1002', ?, 'tuition', 'November 2026', 1500, 1000, 500, 'Cash', 'partial', ?)`).bind(instId, sIds[1], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1003', ?, 'tuition', 'October 2026', 1500, 0, 1500, 'Cash', 'unpaid', ?)`).bind(instId, sIds[2], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1004', ?, 'tuition', 'November 2026', 1500, 0, 1500, 'Cash', 'unpaid', ?)`).bind(instId, sIds[2], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1005', ?, 'tuition', 'September 2026', 1200, 0, 1200, 'Cash', 'unpaid', ?)`).bind(instId, sIds[4], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1006', ?, 'tuition', 'October 2026', 1200, 0, 1200, 'Cash', 'unpaid', ?)`).bind(instId, sIds[4], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1007', ?, 'tuition', 'November 2026', 1200, 0, 1200, 'Cash', 'unpaid', ?)`).bind(instId, sIds[4], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-1008', ?, 'tuition', 'November 2026', 1200, 1200, 0, 'Nagad', 'paid', ?)`).bind(instId, sIds[3], today).run();

      // Exam & Marks for Class 10
      const ex = await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, term, academic_year, class_name, start_date) VALUES (?, 'Annual Examination 2026', 'বার্ষিক পরীক্ষা ২০২৬', 'Annual', '2026', 'Class 10', ?)`).bind(instId, today).run();
      const exId = ex.meta.last_row_id;
      const marksRows = [
        [sIds[0], 'Mathematics', 88, 'A+', 5.0], [sIds[0], 'English', 82, 'A+', 5.0], [sIds[0], 'Physics', 85, 'A+', 5.0], [sIds[0], 'Bangla', 78, 'A', 4.0],
        [sIds[1], 'Mathematics', 92, 'A+', 5.0], [sIds[1], 'English', 86, 'A+', 5.0], [sIds[1], 'Physics', 81, 'A+', 5.0], [sIds[1], 'Bangla', 84, 'A+', 5.0],
        [sIds[2], 'Mathematics', 74, 'A', 4.0], [sIds[2], 'English', 68, 'A-', 3.5], [sIds[2], 'Physics', 71, 'A', 4.0], [sIds[2], 'Bangla', 75, 'A', 4.0]
      ];
      for (const m of marksRows) {
        await db.prepare(`INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa) VALUES (?, ?, ?, ?, 100, ?, ?, ?)`).bind(instId, exId, m[0], m[1], m[2], m[3], m[4]).run();
      }

      await db.prepare(`INSERT INTO payroll (institute_id, teacher_id, month_label, basic_salary, bonus, deduction, net_salary, status, paid_date) VALUES (?, ?, 'November 2026', 24000, 1000, 0, 25000, 'paid', ?)`).bind(instId, t1.meta.last_row_id, today).run();
      await db.prepare(`INSERT INTO expenses (institute_id, category, title, amount, expense_date, method, note) VALUES (?, 'Utility', 'Electricity & Internet Bill', 4800, ?, 'Bank', 'November office bill')`).bind(instId, today).run();
      await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, 'বার্ষিক পরীক্ষার সময়সূচি প্রকাশ', '৬ষ্ঠ থেকে ১০ম শ্রেণির বার্ষিক পরীক্ষা আগামী ১ ডিসেম্বর ২০২৬ থেকে শুরু হবে। অফিস কক্ষ থেকে প্রবেশপত্র সংগ্রহ করুন।', 'all', ?, 1)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO routines (institute_id, class_name, day_name, period_no, time_slot, subject, teacher_name, room_no) VALUES (?, 'Class 10', 'Sunday', 1, '09:00 - 09:45', 'Mathematics', 'Farhana Yasmin', 'Room 201')`).bind(instId).run();
      await db.prepare(`INSERT INTO homework (institute_id, class_name, subject, title, details, due_date, teacher_name) VALUES (?, 'Class 10', 'Mathematics', 'Trigonometry Chapter 9.1', 'Solve exercises 1 to 10 in your homework copy.', ?, 'Farhana Yasmin')`).bind(instId, nextYear.slice(0, 4) + '-12-01').run();
      await db.prepare(`INSERT INTO online_admissions (institute_id, applicant_name, father_name, guardian_phone, class_name, boarding_type, previous_school, address, source_domain, status) VALUES (?, 'Sadia Afrin', 'Md. Jahangir Alam', '01799887766', 'Class 6', 'day', 'Agrabad Primary School', 'Halishahar, Chattogram', 'ctgmodelschool.edu.bd', 'pending')`).bind(instId).run();
      await db.prepare(`INSERT INTO library_books (institute_id, book_code, title, author, category, status) VALUES (?, 'LIB-101', 'Higher Mathematics Guide', 'NCTB', 'Science', 'available')`).bind(instId).run();
      await db.prepare(`INSERT INTO transport_routes (institute_id, route_name, vehicle_no, driver_name, driver_phone, monthly_fare, pickup_points) VALUES (?, 'Agrabad - GEC Route', 'Chatto-Metro-Sha-1122', 'Md. Hanif', '01822334455', 800, 'Agrabad, Dewanhat, Tigerpass, GEC')`).bind(instId).run();
      summary.school = { code: 'SCH101', students: sIds.length, teachers: 3 };
    } else if (spec.type === 'qawmi') {
      const stuData = [
        ['QWM-2026-001', 'Abdullah Al Mamun', 'Md. Solaiman', '01914000444', 'Hifz Department', 'Group A', '01', 'Male', 'O+', 2500, 'residential', 'Room 101'],
        ['QWM-2026-002', 'Omar Faruk', 'Hafez Abdul Latif', '01814000555', 'Hifz Department', 'Group A', '02', 'Male', 'A+', 2500, 'residential', 'Room 101'],
        ['QWM-2026-003', 'Muhammad Anas', 'Md. Belal Uddin', '01714000666', 'Hifz Department', 'Group B', '03', 'Male', 'B+', 2500, 'residential', 'Room 101'],
        ['QWM-2026-004', 'Yusuf Mia', 'Md. Harunur Rashid', '01915000777', 'Nazera', 'Group A', '01', 'Male', 'O+', 1800, 'residential', 'Room 102'],
        ['QWM-2026-005', 'Ibrahim Khalil', 'Md. Nurul Islam', '01716000888', 'Noorani', 'Group A', '01', 'Male', 'AB+', 1200, 'day', ''],
        ['QWM-2026-006', 'Bilal Hossain', 'Md. Shahidul Islam', '01817000999', 'Kitab (Mizan)', 'Group A', '01', 'Male', 'A+', 2200, 'residential', 'Room 102']
      ];
      const sIds = [];
      for (const s of stuData) {
        const r = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee, boarding_type, room_no) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(instId, s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], today, s[9], s[10], s[11]).run();
        sIds.push(r.meta.last_row_id);
      }

      const t1 = await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'U-001', 'Hafez Maulana Ibrahim', 'Senior Hifz Ustad', 'Hifzul Quran', '01955004455', 18000, ?)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'U-002', 'Maulana Abdul Halim', 'Kitab Ustad', 'Fiqh & Hadith', '01855005566', 17000, ?)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'U-003', 'Qari Mahmudul Hasan', 'Nazera & Tajweed Ustad', 'Nazera', '01755006677', 15000, ?)`).bind(instId, today).run();

      // Attendance
      const attToday = ['present', 'present', 'present', 'late', 'present', 'absent'];
      const attYest = ['present', 'present', 'present', 'present', 'absent', 'present'];
      for (let i = 0; i < sIds.length; i++) {
        await db.prepare(`INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, 'student', ?, ?, ?, ?, '')`).bind(instId, sIds[i], stuData[i][4], today, attToday[i]).run();
        await db.prepare(`INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, 'student', ?, ?, ?, ?, '')`).bind(instId, sIds[i], stuData[i][4], yesterday, attYest[i]).run();
      }

      // Rich Hifz Progress
      await db.prepare(`INSERT INTO hifz_progress (institute_id, student_id, record_date, current_para, sabak, sabki, amokhta, quality, teacher_note) VALUES (?, ?, ?, 18, 'Surah Al-Kahf (1-15)', 'Last 7 pages', 'Para 16 & 17', 'excellent', 'মাশাআল্লাহ তাজবিদ ও মুখস্থ খুবই সুন্দর')`).bind(instId, sIds[0], today).run();
      await db.prepare(`INSERT INTO hifz_progress (institute_id, student_id, record_date, current_para, sabak, sabki, amokhta, quality, teacher_note) VALUES (?, ?, ?, 25, 'Surah Ash-Shura (1-20)', 'Last 5 pages', 'Para 23 & 24', 'excellent', 'আগামী ৩ মাসে খতম হিফজ সম্পন্ন হবে ইনশাআল্লাহ')`).bind(instId, sIds[1], today).run();
      await db.prepare(`INSERT INTO hifz_progress (institute_id, student_id, record_date, current_para, sabak, sabki, amokhta, quality, teacher_note) VALUES (?, ?, ?, 7, 'Surah Al-Maidah (82-95)', 'Last 4 pages', 'Para 5 & 6', 'good', 'আমুখতা আরেকটু বেশি পড়তে হবে')`).bind(instId, sIds[2], today).run();

      // Fees + Multi-Month Defaulters
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3001', ?, 'boarding', 'November 2026', 2500, 2500, 0, 'Cash', 'paid', ?)`).bind(instId, sIds[0], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3002', ?, 'boarding', 'November 2026', 2500, 2500, 0, 'bKash', 'paid', ?)`).bind(instId, sIds[1], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3003', ?, 'boarding', 'October 2026', 2500, 0, 2500, 'Cash', 'unpaid', ?)`).bind(instId, sIds[2], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3004', ?, 'boarding', 'November 2026', 2500, 0, 2500, 'Cash', 'unpaid', ?)`).bind(instId, sIds[2], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3005', ?, 'tuition', 'September 2026', 1800, 0, 1800, 'Cash', 'unpaid', ?)`).bind(instId, sIds[3], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3006', ?, 'tuition', 'October 2026', 1800, 0, 1800, 'Cash', 'unpaid', ?)`).bind(instId, sIds[3], today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-3007', ?, 'tuition', 'November 2026', 1800, 0, 1800, 'Cash', 'unpaid', ?)`).bind(instId, sIds[3], today).run();

      // Donations (Lillah, Zakat, Sadaqah)
      await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, 'DON-301', 'Haji Muhammad Musa', '01811445566', 'lillah', 25000, 'Bank', ?, 'এতিম ও লিল্লাহ বোর্ডিং খানা অনুদান')`).bind(instId, today).run();
      await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, 'DON-302', 'Dr. Ashraful Alam', '01711667788', 'zakat', 18000, 'bKash', ?, 'মাসিক যাকাত ফান্ড')`).bind(instId, today).run();
      await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, 'DON-303', 'Alhaj Shamsul Huda', '01911778899', 'sadaqah', 10000, 'Cash', ?, 'মাদরাসা উন্নয়ন ফান্ড')`).bind(instId, today).run();

      // Boarding Rooms
      await db.prepare(`INSERT INTO boarding_rooms (institute_id, room_no, building_name, capacity, warden_name, monthly_seat_fee) VALUES (?, 'Room 101', 'দারুল হিফজ ভবন', 20, 'Hafez Maulana Ibrahim', 2500)`).bind(instId).run();
      await db.prepare(`INSERT INTO boarding_rooms (institute_id, room_no, building_name, capacity, warden_name, monthly_seat_fee) VALUES (?, 'Room 102', 'দারুল নাযেরা ভবন', 16, 'Qari Mahmudul Hasan', 1800)`).bind(instId).run();

      // Exam & Marks
      const ex = await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, term, academic_year, class_name, start_date) VALUES (?, 'Hifz Annual Evaluation 2026', 'বার্ষিক হিফজ ও তাজবিদ মূল্যায়ন ২০২৬', 'Annual', '2026', 'Hifz Department', ?)`).bind(instId, today).run();
      const exId = ex.meta.last_row_id;
      const marksRows = [
        [sIds[0], 'Hifzul Quran', 94, 'A+', 5.0], [sIds[0], 'Tajweed', 89, 'A+', 5.0], [sIds[0], 'Masail & Dua', 90, 'A+', 5.0],
        [sIds[1], 'Hifzul Quran', 96, 'A+', 5.0], [sIds[1], 'Tajweed', 92, 'A+', 5.0], [sIds[1], 'Masail & Dua', 88, 'A+', 5.0],
        [sIds[2], 'Hifzul Quran', 81, 'A+', 5.0], [sIds[2], 'Tajweed', 78, 'A', 4.0], [sIds[2], 'Masail & Dua', 84, 'A+', 5.0]
      ];
      for (const m of marksRows) {
        await db.prepare(`INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa) VALUES (?, ?, ?, ?, 100, ?, ?, ?)`).bind(instId, exId, m[0], m[1], m[2], m[3], m[4]).run();
      }

      await db.prepare(`INSERT INTO payroll (institute_id, teacher_id, month_label, basic_salary, bonus, deduction, net_salary, status, paid_date) VALUES (?, ?, 'November 2026', 18000, 0, 0, 18000, 'paid', ?)`).bind(instId, t1.meta.last_row_id, today).run();
      await db.prepare(`INSERT INTO expenses (institute_id, category, title, amount, expense_date, method, note) VALUES (?, 'Boarding Mess', 'মাসিক বোর্ডিং বাজার ও গ্যাস বিল', 22500, ?, 'Cash', 'চাল, ডাল ও সবজি ক্রয়')`).bind(instId, today).run();
      await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, 'বার্ষিক হিফজ খতম ও দোয়া মাহফিল', 'আগামী ১৫ ডিসেম্বর ২০২৬ বাদ আসর মাদরাসা প্রাঙ্গণে বার্ষিক পাগড়ি প্রদান ও দোয়া মাহফিল অনুষ্ঠিত হবে। সকল অভিভাবকবৃন্দকে উপস্থিত থাকার অনুরোধ করা হলো।', 'all', ?, 1)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO routines (institute_id, class_name, day_name, period_no, time_slot, subject, teacher_name, room_no) VALUES (?, 'Hifz Department', 'Sunday', 1, '05:30 - 07:30', 'ফজরের পর সবক শোনা', 'Hafez Maulana Ibrahim', 'Room 101')`).bind(instId).run();
      await db.prepare(`INSERT INTO homework (institute_id, class_name, subject, title, details, due_date, teacher_name) VALUES (?, 'Hifz Department', 'Hifzul Quran & Tajweed', 'পারা ১২ (সবকী ও আমুখতা রিভিশন)', 'মাখরাজ ও গুন্নাহসহ পারা ১২ সম্পূর্ণ মুখস্থ করে আগামীকাল ফজরের পর শোনাতে হবে।', ?, 'Hafez Maulana Ibrahim')`).bind(instId, addDaysISO(today, 2)).run();
      await db.prepare(`INSERT INTO homework (institute_id, class_name, subject, title, details, due_date, teacher_name) VALUES (?, 'Nazera Department', 'Tajweed & Masail', 'সুরাহ ইয়াসিন তিলাওয়াত ও ওযুর ফরজ মুখস্থ', 'সঠিক তাজবিদসহ সুরাহ ইয়াসিন প্রথম রুকু ও ওযুর ৪ ফরজ অনুশীলন।', ?, 'Qari Mahmudul Hasan')`).bind(instId, addDaysISO(today, 3)).run();
      summary.qawmi = { code: 'QWM303', students: sIds.length, teachers: 3 };
    } else {
      const s1 = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee) VALUES (?, 'ALI-2026-001', 'Mahfuzur Rahman', 'Hafez Nurul Amin', '01713000333', 'Dakhil 10', 'General', '01', 'Male', 'A+', ?, 1000)`).bind(instId, today).run();
      const s2 = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, roll_no, gender, blood_group, admission_date, monthly_fee) VALUES (?, 'ALI-2026-002', 'Ayesha Siddika', 'Maulana Rafiq', '01813000444', 'Dakhil 10', 'General', '02', 'Female', 'O+', ?, 1000)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, basic_salary, joining_date) VALUES (?, 'T-101', 'Maulana Shariful Islam', 'Muhaddith / Lecturer', 'Quran & Hadith', '01855003344', 20000, ?)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status) VALUES (?, 'student', ?, 'Dakhil 10', ?, 'present'), (?, 'student', ?, 'Dakhil 10', ?, 'present')`).bind(instId, s1.meta.last_row_id, today, instId, s2.meta.last_row_id, today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-2001', ?, 'tuition', 'November 2026', 1000, 1000, 0, 'Nagad', 'paid', ?)`).bind(instId, s1.meta.last_row_id, today).run();
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date) VALUES (?, 'RCP-2002', ?, 'tuition', 'November 2026', 1000, 0, 1000, 'Cash', 'unpaid', ?)`).bind(instId, s2.meta.last_row_id, today).run();
      await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, 'DON-201', 'Alhaj Abdul Malek', '01711998877', 'lillah', 15000, 'Bank', ?, 'Monthly Lillah Support')`).bind(instId, today).run();
      const ex = await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, term, academic_year, class_name, start_date) VALUES (?, 'Dakhil Test Exam 2026', 'দাখিল নির্বাচনী পরীক্ষা ২০২৬', 'Test', '2026', 'Dakhil 10', ?)`).bind(instId, today).run();
      await db.prepare(`INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa) VALUES (?, ?, ?, 'Quran Majid', 100, 91, 'A+', 5.0), (?, ?, ?, 'Arabic 1st Paper', 100, 84, 'A+', 5.0)`).bind(instId, ex.meta.last_row_id, s1.meta.last_row_id, instId, ex.meta.last_row_id, s1.meta.last_row_id).run();
      await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, 'দাখিল ফরম পূরণ নোটিশ', 'সকল দাখিল পরীক্ষার্থীদের আগামী সপ্তাহের মধ্যে অফিস কক্ষে যোগাযোগ করার জন্য অনুরোধ করা হলো।', 'all', ?, 1)`).bind(instId, today).run();
      summary.alia = { code: 'ALI202', students: 2, teachers: 1 };
    }
  }
  return summary;
}



async function getOnlineChargePct(db) {
  try {
    const row = await db.prepare('SELECT value FROM settings WHERE key = "online_charge_percent"').first();
    const n = Number(row?.value);
    return Number.isFinite(n) && n >= 0 && n <= 25 ? n : 1.5;
  } catch { return 1.5; }
}

function genPayRef(prefix = 'PAY') {
  return `${prefix}-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
}

function calcOnlinePayment(base, pct = 1.5) {
  const b = Math.max(0, Number(base || 0));
  const p = Number.isFinite(Number(pct)) && Number(pct) >= 0 ? Number(pct) : 1.5;
  const rawTotal = b * (1 + p / 100);
  const total = Math.ceil(rawTotal);
  const charge = Math.max(0, total - Math.floor(b));
  return { base_amount: Number(b.toFixed(2)), charge_percent: p, charge_amount: charge, total_amount: total };
}

async function verifyWebhookHmac(rawBody, sigHex, secret) {
  if (!secret || !sigHex) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const expected = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
  return timingSafeEqual(String(sigHex).trim().toLowerCase(), expected);
}

async function isDuplicateTrxId(db, trxId) {
  const t = String(trxId || '').trim();
  if (!t) return false;
  const p1 = await db.prepare('SELECT id FROM payments WHERE lower(trx_id) = lower(?)').bind(t).first();
  if (p1) return true;
  const p2 = await db.prepare('SELECT id FROM subscription_payments WHERE lower(trx_id) = lower(?)').bind(t).first();
  return Boolean(p2);
}

async function applyPaymentSideEffectsOnce(db, paymentRow) {
  if (!paymentRow || Number(paymentRow.subscription_applied || 0) === 1 || paymentRow.status !== 'paid') return false;
  if (paymentRow.payment_category === 'subscription' && paymentRow.institute_id) {
    const rawInst = await db.prepare('SELECT id, parent_institute_id, subscription_end, referred_by FROM institutes WHERE id = ?').bind(paymentRow.institute_id).first();
    if (!rawInst) return false;
    const rootId = Number(rawInst.parent_institute_id || rawInst.id);
    const rootInst = (rawInst.parent_institute_id && rootId)
      ? ((await db.prepare('SELECT id, subscription_end, referred_by FROM institutes WHERE id = ?').bind(rootId).first()) || rawInst)
      : rawInst;
    const days = paymentRow.billing_cycle === 'yearly' ? 365 : 30;
    const base = rootInst.subscription_end && rootInst.subscription_end > todayISO() ? rootInst.subscription_end : todayISO();
    const newEnd = addDaysISO(base, days);
    // D1 batch runs atomically: extends Root + all non-suspended branches together.
    const results = await db.batch([
      db.prepare(`UPDATE institutes SET status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'active' END, plan_id = ?, billing_cycle = ?, subscription_end = ?
        WHERE (id = ? OR parent_institute_id = ?) AND EXISTS (SELECT 1 FROM payments WHERE id = ? AND subscription_applied = 0 AND status = 'paid')`)
        .bind(paymentRow.plan_id || 1, paymentRow.billing_cycle || 'monthly', newEnd, rootId, rootId, paymentRow.id),
      db.prepare("UPDATE payments SET subscription_applied = 1 WHERE id = ? AND subscription_applied = 0 AND status = 'paid'")
        .bind(paymentRow.id)
    ]);
    const appliedNow = Number(results?.[1]?.meta?.changes || 0) > 0;
    if (appliedNow) {
      try {
        const refCode = String(rootInst.referred_by || rawInst.referred_by || '').trim().toUpperCase();
        const payAmt = Number(paymentRow.base_amount || paymentRow.total_amount || paymentRow.amount || 0);
        if (refCode && payAmt > 0) {
          const partner = await db.prepare("SELECT id, code, tier, commission_rate FROM partners WHERE upper(code) = ? AND status = 'active'").bind(refCode).first();
          if (partner) {
            let eligible = true;
            if (String(partner.tier || 'reseller') === 'referral') {
              const prev = await db.prepare('SELECT COUNT(*) as c FROM partner_commissions WHERE partner_id = ? AND institute_id = ?').bind(partner.id, rootId).first();
              if (Number(prev?.c || 0) > 0) eligible = false;
            }
            if (eligible) {
              const rate = Math.min(50, Math.max(0, Number(partner.commission_rate ?? 30)));
              const commAmt = Math.round((payAmt * rate) / 100);
              if (commAmt > 0) {
                await db.prepare(`INSERT OR IGNORE INTO partner_commissions (partner_id, institute_id, payment_id, payment_amount, commission_rate, commission_amount, status) VALUES (?, ?, ?, ?, ?, ?, 'unpaid')`)
                  .bind(partner.id, rootId, paymentRow.id, payAmt, rate, commAmt).run();
              }
            }
          }
        }
      } catch {}
    }
    return appliedNow;
  }
  if (paymentRow.payment_category === 'student_fee' && paymentRow.institute_id && paymentRow.student_id) {
    const result = await db.prepare("UPDATE payments SET subscription_applied = 1 WHERE id = ? AND subscription_applied = 0 AND status = 'paid'")
      .bind(paymentRow.id).run();
    return Number(result?.meta?.changes || 0) > 0;
  }
  return false;
}

async function performPrincipalHandover(db, targetInstId, b, actor, request) {
  const inst = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(targetInstId).first();
  if (!inst) return { error: 'Institute not found.', status: 404 };
  const newName = String(b.new_principal_name || '').trim().slice(0, 120);
  if (newName.length < 2) return { error: 'New Principal / Head name is required.', status: 400 };
  const newTitle = String(b.new_principal_title || inst.principal_title || 'Principal').trim().slice(0, 80);
  const newPhone = String(b.new_phone || '').trim().slice(0, 30);
  const newEmail = String(b.new_email || '').trim().toLowerCase().slice(0, 120);
  const newPassword = String(b.new_password || '').trim();
  const handoverDate = String(b.handover_date || todayISO()).trim().slice(0, 20);
  const fromDate = String(b.from_date || inst.created_at || '').slice(0, 10);
  const note = String(b.note || '').trim().slice(0, 260);
  const suspendPrev = b.suspend_previous_admin !== false && b.suspend_previous_admin !== 'false' && b.suspend_previous_admin !== 0;

  if (newEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return { error: 'Please enter a valid email address for the new admin.', status: 400 };
    if (newPassword.length < 6) return { error: 'New admin password must be at least 6 characters.', status: 400 };
    const existingOther = await db.prepare('SELECT id, institute_id FROM users WHERE lower(email) = ?').bind(newEmail).first();
    if (existingOther && Number(existingOther.institute_id || 0) !== Number(targetInstId)) {
      return { error: 'This email is already registered with another institute.', status: 409 };
    }
  }

  // 1. Archive outgoing principal in principal_history
  if (inst.principal_name) {
    await db.prepare(`INSERT INTO principal_history (institute_id, principal_name, principal_title, phone, email, from_date, to_date, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(targetInstId, inst.principal_name, inst.principal_title || 'Principal', inst.phone || '', inst.email || '', fromDate, handoverDate, note || 'Principal handover').run();
  }

  // 2. Update institutes profile (and signature if provided)
  let nextSig = inst.signature_data || '';
  let nextDocSigs = inst.document_signatures || '{}';
  if (b.new_signature_data && String(b.new_signature_data).startsWith('data:image/')) {
    nextSig = String(b.new_signature_data).slice(0, 350000);
    try {
      const parsed = JSON.parse(nextDocSigs || '{}');
      parsed.principal_sig = nextSig;
      nextDocSigs = JSON.stringify(parsed);
    } catch {}
  } else if (b.clear_old_signature) {
    nextSig = '';
    try {
      const parsed = JSON.parse(nextDocSigs || '{}');
      parsed.principal_sig = '';
      nextDocSigs = JSON.stringify(parsed);
    } catch {}
  }
  await db.prepare('UPDATE institutes SET principal_name = ?, principal_title = ?, signature_data = ?, document_signatures = ? WHERE id = ?')
    .bind(newName, newTitle, nextSig, nextDocSigs, targetInstId).run();

  // 3. Optional Admin Login Transfer (suspend old admin + activate new admin with 100k PBKDF2)
  let transferredLogin = false;
  if (newEmail) {
    if (suspendPrev) {
      await db.prepare("UPDATE users SET status = 'suspended' WHERE institute_id = ? AND role = 'admin' AND lower(email) != ?")
        .bind(targetInstId, newEmail).run();
    }
    const passHash = await hashPassword(newPassword);
    const sameInstUser = await db.prepare('SELECT id FROM users WHERE institute_id = ? AND lower(email) = ?').bind(targetInstId, newEmail).first();
    if (sameInstUser) {
      await db.prepare("UPDATE users SET role = 'admin', name = ?, phone = ?, password_hash = ?, status = 'active', login_approved = 1 WHERE id = ?")
        .bind(newName, newPhone || inst.phone || '', passHash, sameInstUser.id).run();
    } else {
      await db.prepare("INSERT INTO users (institute_id, role, name, email, phone, password_hash, status, login_approved) VALUES (?, 'admin', ?, ?, ?, ?, 'active', 1)")
        .bind(targetInstId, newName, newEmail, newPhone || inst.phone || '', passHash).run();
    }
    transferredLogin = true;
  }

  // 4. Optional Teachers & Staff sync for Attendance & Payroll
  let syncedStaff = false;
  const addToStaff = b.add_to_staff === true || b.add_to_staff === 'true' || b.add_to_staff === '1' || b.add_to_staff === 1;
  const deactivateOldStaff = b.deactivate_old_staff !== false && b.deactivate_old_staff !== 'false' && b.deactivate_old_staff !== 0;
  if (deactivateOldStaff && inst.principal_name) {
    try {
      await db.prepare("UPDATE teachers SET status = 'inactive' WHERE institute_id = ? AND lower(trim(name)) = lower(trim(?))")
        .bind(targetInstId, inst.principal_name).run();
    } catch {}
  }
  if (addToStaff) {
    const basicSal = Math.max(0, Math.round(Number(b.new_basic_salary || 0)));
    const existingStaff = await db.prepare('SELECT id FROM teachers WHERE institute_id = ? AND lower(trim(name)) = lower(trim(?))').bind(targetInstId, newName).first();
    if (existingStaff) {
      await db.prepare("UPDATE teachers SET designation = ?, phone = ?, email = ?, basic_salary = ?, status = 'active' WHERE id = ?")
        .bind(newTitle, newPhone || inst.phone || '', newEmail || '', basicSal, existingStaff.id).run();
    } else {
      const empCode = 'PRN-' + String(Date.now()).slice(-5);
      await db.prepare("INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, email, joining_date, basic_salary, status) VALUES (?, ?, ?, ?, 'Administration', ?, ?, ?, ?, 'active')")
        .bind(targetInstId, empCode, newName, newTitle, newPhone || inst.phone || '', newEmail || '', handoverDate, basicSal).run();
    }
    syncedStaff = true;
  }

  await logAudit(db, actor.email, actor.role, 'PRINCIPAL_HANDOVER', `INST #${targetInstId} (${inst.code}): ${inst.principal_name || '-'} -> ${newName} (${newTitle})${transferredLogin ? ' | Admin login transferred to ' + newEmail : ''}${syncedStaff ? ' | Synced to Teachers/Payroll' : ''}`, request);
  const principalHistory = (await db.prepare('SELECT * FROM principal_history WHERE institute_id = ? ORDER BY id DESC LIMIT 30').bind(targetInstId).all()).results || [];
  return { ok: true, transferred_login: transferredLogin, synced_staff: syncedStaff, principalHistory };
}

async function handleApi(request, env, url, path) {
  const db = env.DB;
  const method = request.method;

  // =========================================================================
  // STANDALONE BIOMETRIC / FACE / RFID TERMINAL PUSH WEBHOOK (ZERO MOBILE)
  // =========================================================================
  if (path === '/api/integration/biometric-push' && method === 'POST') {
    const bioIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'bio-ip:' + await sha256Hex(bioIp), 120, 60)) {
      return jsonRes({ error: 'Rate limit exceeded for biometric push.' }, 429);
    }
    const key = String(request.headers.get('X-API-Key') || request.headers.get('X-Institute-Key') || '').trim();
    if (!key) return jsonRes({ error: 'Missing X-API-Key header (query string keys are not allowed).' }, 401);
    const body = await request.json().catch(() => ({}));
    const inst = await db.prepare('SELECT * FROM institutes WHERE api_key = ?').bind(key).first();
    const chk = await checkLicenseActive(db, inst);
    if (!chk.ok) return jsonRes({ error: chk.reason }, 403);
    const records = Array.isArray(body.records) ? body.records : [body];
    let processed = 0, duplicates = 0, unmatched = 0;
    const deviceId = String(body.device_id || 'Gate-Terminal').trim();
    for (const rec of records.slice(0, 200)) {
      const rawCode = String(rec.uid || rec.card_no || rec.student_uid || rec.emp_code || '').trim();
      const clean = rawCode.includes('|') ? rawCode.split('|').pop().trim() : rawCode;
      if (!clean) { unmatched++; continue; }
      const punchDate = String(rec.punch_time || rec.att_date || todayISO()).slice(0, 10);
      const mode = String(rec.mode || 'biometric').trim().toUpperCase();
      let targetType = 'student', targetId = 0, clsName = '';
      const stu = await db.prepare('SELECT id, class_name FROM students WHERE institute_id = ? AND (upper(student_uid) = upper(?) OR upper(roll_no) = upper(?)) LIMIT 1').bind(inst.id, clean, clean).first();
      if (stu) { targetId = stu.id; clsName = stu.class_name || ''; }
      else {
        const tch = await db.prepare('SELECT id, designation FROM teachers WHERE institute_id = ? AND upper(emp_code) = upper(?) LIMIT 1').bind(inst.id, clean).first();
        if (tch) { targetType = 'teacher'; targetId = tch.id; clsName = tch.designation || 'Teacher'; }
      }
      if (!targetId) { unmatched++; continue; }
      const ex = await db.prepare('SELECT id FROM attendance WHERE institute_id = ? AND target_type = ? AND target_id = ? AND att_date = ?').bind(inst.id, targetType, targetId, punchDate).first();
      if (ex) { duplicates++; continue; }
      await db.prepare('INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(inst.id, targetType, targetId, clsName, punchDate, 'present', `${mode} Terminal (${deviceId})`).run();
      processed++;
    }
    return jsonRes({ ok: true, processed, duplicates, unmatched });
  }

  // =========================================================================
  // PARTIAL OWN-SERVER INTEGRATION & WIDGET API (CENTRAL LICENSE ENFORCED!)
  // =========================================================================
  if (path.startsWith('/api/v1/widget/')) {
    const segs = path.replace('/api/v1/widget/', '').split('/');
    const code = decodeURIComponent(segs[0] || '').toUpperCase();
    const sub = segs[1] || '';
    const keyParam = url.searchParams.get('key') || request.headers.get('X-Institute-Key') || '';

    const inst = await db.prepare('SELECT * FROM institutes WHERE upper(code) = ?').bind(code).first();
    const lic = await checkLicenseActive(db, inst);
    if (!lic.ok) return jsonRes({ error: lic.reason, license_valid: false }, 403);

    // Require valid API key for external API/server bridge calls (micro-site public view can pass key or same-origin)
    const origin = request.headers.get('Origin') || request.headers.get('Referer') || '';
    const fetchSite = String(request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
    let sameOriginBrowser = false;
    try { sameOriginBrowser = fetchSite === 'same-origin' && Boolean(origin) && new URL(origin).origin === url.origin; } catch { sameOriginBrowser = false; }
    if (!sameOriginBrowser && (!keyParam || keyParam !== inst.api_key)) {
      return jsonRes({ error: 'Invalid or missing Institute360 API Key.', license_valid: false }, 403);
    }
    if (!sameOriginBrowser && origin && !isDomainAllowed(inst.allowed_domains, origin)) {
      return jsonRes({ error: 'Domain not whitelisted in Institute360 Integration Settings.', license_valid: false }, 403);
    }

    if (!sub && method === 'GET') {
      const notices = (await db.prepare('SELECT id, title, body, audience, notice_date, is_pinned FROM notices WHERE institute_id = ? AND audience IN ("all","parents","students") ORDER BY is_pinned DESC, id DESC LIMIT 15').bind(inst.id).all()).results;
      const teachers = (await db.prepare('SELECT name, designation, subject FROM teachers WHERE institute_id = ? AND status = "active" LIMIT 30').bind(inst.id).all()).results;
      const studentCount = (await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id = ?').bind(inst.id).first())?.c || 0;
      return jsonRes({
        license_valid: true,
        powered_by: 'Institute360',
        institute: {
          code: inst.code, name_en: inst.name_en, name_bn: inst.name_bn, type: inst.type,
          eiin: inst.eiin, phone: inst.phone, address: inst.address, logo_data: inst.logo_data,
          principal_name: inst.principal_name, principal_title: inst.principal_title, principal_speech: inst.principal_speech
        },
        stats: { students: studentCount, teachers: teachers.length },
        notices,
        teachers
      });
    }

    if (sub === 'admission' && method === 'POST') {
      const b = await request.json();
      if (!b.applicant_name || !b.guardian_phone || !b.class_name) {
        return jsonRes({ error: 'Applicant name, guardian phone, and class are required.' }, 400);
      }
      const srcHost = origin ? (() => { try { return new URL(origin).hostname; } catch { return 'External Website'; } })() : 'Institute360 Public';
      await db.prepare(`INSERT INTO online_admissions (institute_id, applicant_name, father_name, mother_name, guardian_phone, class_name, boarding_type, previous_school, address, source_domain, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`)
        .bind(inst.id, String(b.applicant_name).trim(), String(b.father_name || ''), String(b.mother_name || ''), String(b.guardian_phone).trim(), String(b.class_name).trim(), b.boarding_type || 'day', String(b.previous_school || ''), String(b.address || ''), srcHost).run();
      return jsonRes({ ok: true, message: 'Admission application submitted to Institute360!' }, 201);
    }

    if (sub === 'portal' && method === 'POST') {
      const b = await request.json();
      const studentKey = String(b.student_uid || '').trim();
      const phone = String(b.phone || '').trim();
      if (!phone || !studentKey) return jsonRes({ error: 'Student ID/roll and guardian phone are required.' }, 400);
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const ipKey = 'widget-portal-ip:' + await sha256Hex(ip);
      const lookupKey = 'widget-portal:' + await sha256Hex(`${ip}|${inst.code}|${studentKey}|${phone}`);
      if (!await consumeRateLimit(db, ipKey, 30, 900) || !await consumeRateLimit(db, lookupKey, 8, 900)) return jsonRes({ error: 'Too many lookup attempts. Please try again after 15 minutes.' }, 429);
      const student = await db.prepare('SELECT * FROM students WHERE institute_id = ? AND (upper(student_uid) = upper(?) OR roll_no = ?) AND (guardian_phone = ? OR phone = ?)')
        .bind(inst.id, studentKey, studentKey, phone, phone).first();
      if (!student) return jsonRes({ error: 'Student not found.' }, 404);
      const attendance = safePublicAttendance((await db.prepare('SELECT id, class_name, att_date, status FROM attendance WHERE institute_id = ? AND target_type = "student" AND target_id = ? ORDER BY att_date DESC LIMIT 30').bind(inst.id, student.id).all()).results);
      const fees = (await db.prepare('SELECT * FROM fees WHERE institute_id = ? AND student_id = ? ORDER BY id DESC LIMIT 20').bind(inst.id, student.id).all()).results;
      const marks = (await db.prepare('SELECT m.*, e.title_en, e.title_bn FROM marks m LEFT JOIN exams e ON m.exam_id = e.id WHERE m.institute_id = ? AND m.student_id = ? ORDER BY m.id DESC').bind(inst.id, student.id).all()).results;
      const hifz = (await db.prepare('SELECT * FROM hifz_progress WHERE institute_id = ? AND student_id = ? ORDER BY record_date DESC LIMIT 15').bind(inst.id, student.id).all()).results;
      return jsonRes({ license_valid: true, institute: { code: inst.code, name_en: inst.name_en, name_bn: inst.name_bn, type: inst.type }, student: safePublicStudent(student), attendance: safePublicAttendance(attendance), fees, marks, hifz });
    }
  }

  // --- PUBLIC ROUTES ---
  const pubAdmInfoMatch = path.match(/^\/api\/public\/admission-info\/([^/]+)$/);
  if (pubAdmInfoMatch && method === 'GET') {
    const code = decodeURIComponent(pubAdmInfoMatch[1]).trim().toUpperCase();
    const inst = await db.prepare('SELECT id, code, name_en, name_bn, type, eiin, phone, address, logo_data, principal_name, principal_title, status, fee_charge_percent, fee_payment_info FROM institutes WHERE upper(code) = ?').bind(code).first();
    if (!inst) return jsonRes({ error: 'Institution not found.' }, 404);
    if (inst.status === 'suspended') return jsonRes({ error: 'Online admission is currently closed for this institution.' }, 403);
    const chargePct = (inst.fee_charge_percent !== null && inst.fee_charge_percent !== undefined) ? Number(inst.fee_charge_percent) : await getOnlineChargePct(db);
    return jsonRes({ institute: { ...inst, online_charge_percent: chargePct } });
  }
  const pubAdmSubmitMatch = path.match(/^\/api\/public\/admission\/([^/]+)$/);
  if (pubAdmSubmitMatch && method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'pub-adm:' + await sha256Hex(ip), 15, 900)) {
      return jsonRes({ error: 'Too many admission submissions. Please try again later.' }, 429);
    }
    const code = decodeURIComponent(pubAdmSubmitMatch[1]).trim().toUpperCase();
    const inst = await db.prepare('SELECT id, code, name_en, name_bn, status, fee_charge_percent FROM institutes WHERE upper(code) = ?').bind(code).first();
    if (!inst) return jsonRes({ error: 'Institution not found.' }, 404);
    if (inst.status === 'suspended') return jsonRes({ error: 'Online admission is currently closed for this institution.' }, 403);
    const admGate = await checkPlanFeature(db, inst, 'admission');
    if (!admGate.ok) return jsonRes({ error: admGate.error, upgrade_required: true }, 403);
    const b = await request.json();
    const appName = String(b.applicant_name || '').trim();
    const gPhone = String(b.guardian_phone || '').trim();
    const clsName = String(b.class_name || '').trim();
    const dob = String(b.dob || '').trim();
    const brn = String(b.birth_reg_no || '').trim();
    const religion = String(b.religion || '').trim();
    const fatherName = String(b.father_name || '').trim();
    const motherName = String(b.mother_name || '').trim();
    const gName = String(b.guardian_name || '').trim();
    const gNid = String(b.guardian_nid || '').trim();
    const addr = String(b.address || '').trim();
    const permAddr = String(b.permanent_address || '').trim();
    let photoData = String(b.photo_data || '').trim();
    if (!appName || !gName || !gPhone || !clsName || !dob || !brn || !religion || !fatherName || !motherName || !gNid || !addr || !permAddr) {
      return jsonRes({ error: 'Required fields missing: Name, DOB, Birth Reg/NID, Religion, Father/Mother/Guardian Name, Guardian Phone, Guardian NID, Present & Permanent Address are mandatory.' }, 400);
    }
    if (!photoData || photoData.length > 350000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(photoData)) {
      return jsonRes({ error: 'A valid student passport photo (JPEG/PNG under 250 KB) is mandatory.' }, 400);
    }
    const ins = await db.prepare(`INSERT INTO online_admissions (institute_id, applicant_name, father_name, mother_name, guardian_phone, class_name, boarding_type, previous_school, address, source_domain, status, dob, birth_reg_no, gender, blood_group, religion, guardian_name, guardian_nid, guardian_occupation, permanent_address, shift_name, study_group, previous_class, previous_result, lillah_orphan, photo_data, admission_fee_method, admission_fee_trx, admission_fee_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        inst.id, appName, String(b.father_name || '').trim(), String(b.mother_name || '').trim(), gPhone, clsName,
        b.boarding_type === 'residential' ? 'residential' : 'day', String(b.previous_school || '').trim(),
        String(b.address || '').trim(), String(b.source_domain || 'Public School Link').trim(),
        String(b.dob || '').trim(), String(b.birth_reg_no || '').trim(), String(b.gender || 'Male').trim(),
        String(b.blood_group || '').trim(), String(b.religion || 'Islam').trim(),
        gName, String(b.guardian_nid || '').trim(), String(b.guardian_occupation || '').trim(),
        String(b.permanent_address || '').trim(), String(b.shift_name || 'Morning').trim(),
        String(b.study_group || 'General').trim(), String(b.previous_class || '').trim(),
        String(b.previous_result || '').trim(), String(b.lillah_orphan || 'no').trim(),
        photoData, String(b.admission_fee_method || '').trim(), String(b.admission_fee_trx || '').trim(), Math.max(0, Number(b.admission_fee_amount || 0))
      ).run();
    const appId = ins.meta?.last_row_id || 0;
    const refNo = `ADM-${inst.code}-${appId}`;
    const admFeeBase = Math.max(0, Number(b.admission_fee_amount || 0));
    const admFeeTrx = String(b.admission_fee_trx || '').trim();
    const admFeeMethod = String(b.admission_fee_method || '').trim();
    let chargeBreakdown = null;
    if (admFeeTrx && admFeeBase > 0 && admFeeMethod) {
      if (await isDuplicateTrxId(db, admFeeTrx)) return jsonRes({ error: 'This Transaction ID has already been used.' }, 409);
      const pct = (inst.fee_charge_percent !== null && inst.fee_charge_percent !== undefined) ? Number(inst.fee_charge_percent) : await getOnlineChargePct(db);
      chargeBreakdown = calcOnlinePayment(admFeeBase, pct);
      const pRef = genPayRef('ADM');
      await db.prepare(`INSERT INTO payments (payment_ref, institute_id, payment_category, base_amount, charge_percent, charge_amount, total_amount, method, trx_id, sender_phone, status, note) VALUES (?, ?, 'admission_fee', ?, ?, ?, ?, ?, ?, ?, 'under_review', ?)`)
        .bind(pRef, inst.id, chargeBreakdown.base_amount, chargeBreakdown.charge_percent, chargeBreakdown.charge_amount, chargeBreakdown.total_amount, admFeeMethod, admFeeTrx, gPhone, `Admission ${refNo} (${appName}) | Base ৳${chargeBreakdown.base_amount} + ${chargeBreakdown.charge_percent}% (৳${chargeBreakdown.charge_amount}) = ৳${chargeBreakdown.total_amount}`).run();
    }
    return jsonRes({ ok: true, application_id: appId, ref_no: refNo, institute_name: inst.name_en, charge_breakdown: chargeBreakdown });
  }
  const pubAdmStatusMatch = path.match(/^\/api\/public\/admission-status\/([^/]+)$/);
  if (pubAdmStatusMatch && method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'pub-adm-st:' + await sha256Hex(ip), 25, 900)) {
      return jsonRes({ error: 'Too many status checks. Please try again later.' }, 429);
    }
    const code = decodeURIComponent(pubAdmStatusMatch[1]).trim().toUpperCase();
    const inst = await db.prepare('SELECT id, code, name_en, name_bn FROM institutes WHERE upper(code) = ?').bind(code).first();
    if (!inst) return jsonRes({ error: 'Institution not found.' }, 404);
    const b = await request.json();
    const refRaw = String(b.ref_no || '').trim().toUpperCase();
    const gPhone = String(b.guardian_phone || '').trim();
    const idMatch = refRaw.match(/(\d+)$/);
    const appId = idMatch ? Number(idMatch[1]) : 0;
    if (!appId || !gPhone) return jsonRes({ error: 'Application Ref No and Guardian Phone are required.' }, 400);
    const adm = await db.prepare('SELECT id, applicant_name, class_name, shift_name, study_group, boarding_type, status, created_at FROM online_admissions WHERE id = ? AND institute_id = ? AND guardian_phone = ?')
      .bind(appId, inst.id, gPhone).first();
    if (!adm) return jsonRes({ error: 'No matching admission application found.' }, 404);
    return jsonRes({ ok: true, ref_no: `ADM-${inst.code}-${adm.id}`, application: adm });
  }

  if (path === '/api/public/demo-login' && method === 'POST') {
    if (env.DEMO_LOGIN_ENABLED !== 'true') return jsonRes({ error: 'Live demo login is temporarily disabled. Please contact Institute360.' }, 503);
    if (typeof env.JWT_SECRET !== 'string' || env.JWT_SECRET.length < 32) return jsonRes({ error: 'Authentication is not configured. Please contact the administrator.' }, 503);
    const demoIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'demo-login:' + await sha256Hex(demoIp), 20, 900)) return jsonRes({ error: 'Too many demo login requests. Please try again later.' }, 429);
    const body = await request.json().catch(() => ({}));
    const rawType = String(body.type || 'school').toLowerCase();
    const map = { school: 'school@demo.com', general: 'school@demo.com', qawmi: 'qawmi@demo.com', hifz: 'qawmi@demo.com', alia: 'alia@demo.com' };
    const demoEmail = map[rawType] || 'school@demo.com';
    let user = await db.prepare('SELECT * FROM users WHERE lower(email) = ?').bind(demoEmail).first();
    let inst = user && user.institute_id ? await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(user.institute_id).first() : null;
    if (!user || !inst) {
      await seedRichDemoData(db);
      user = await db.prepare('SELECT * FROM users WHERE lower(email) = ?').bind(demoEmail).first();
      inst = user && user.institute_id ? await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(user.institute_id).first() : null;
    } else {
      const stuCnt = await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id = ?').bind(inst.id).first();
      if (!stuCnt || stuCnt.c < 3) {
        await seedRichDemoData(db);
        user = await db.prepare('SELECT * FROM users WHERE lower(email) = ?').bind(demoEmail).first();
        inst = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(user.institute_id).first();
      }
    }
    if (!user || !inst) return jsonRes({ error: 'Demo account unavailable' }, 500);
    const token = await signToken({ uid: user.id, role: user.role, institute_id: user.institute_id }, env.JWT_SECRET);
    const safeUser = { id: user.id, institute_id: user.institute_id, role: user.role, name: user.name, email: user.email, phone: user.phone, assigned_class: user.assigned_class || 'ALL' };
    const safeInstitute = { ...inst };
    delete safeInstitute.api_key; delete safeInstitute.sms_api_key;
    const csrfTok = genApiKey('csrf_');
    const isHttps = url.protocol === 'https:';
    if (inst && inst.code === 'QWM303') {
      try {
        const hwCnt = (await db.prepare('SELECT COUNT(*) as c FROM homework WHERE institute_id = ?').bind(inst.id).first())?.c || 0;
        if (hwCnt === 0) {
          await db.prepare(`INSERT INTO homework (institute_id, class_name, subject, title, details, due_date, teacher_name) VALUES (?, 'Hifz Department', 'Hifzul Quran & Tajweed', 'পারা ১২ (সবকী ও আমুখতা রিভিশন)', 'মাখরাজ ও গুন্নাহসহ পারা ১২ সম্পূর্ণ মুখস্থ করে আগামীকাল ফজরের পর শোনাতে হবে।', ?, 'Hafez Maulana Ibrahim')`).bind(inst.id, addDaysISO(todayISO(), 2)).run();
          await db.prepare(`INSERT INTO homework (institute_id, class_name, subject, title, details, due_date, teacher_name) VALUES (?, 'Nazera Department', 'Tajweed & Masail', 'সুরাহ ইয়াসিন তিলাওয়াত ও ওযুর ফরজ মুখস্থ', 'সঠিক তাজবিদসহ সুরাহ ইয়াসিন প্রথম রুকু ও ওযুর ৪ ফরজ অনুশীলন।', ?, 'Qari Mahmudul Hasan')`).bind(inst.id, addDaysISO(todayISO(), 3)).run();
        }
      } catch {}
    }
    return jsonRes({ csrf_token: csrfTok, user: safeUser, institute: safeInstitute }, 200, makeSessionCookies(token, csrfTok, isHttps));
  }

  if (path === '/api/public/bootstrap' && method === 'GET') {
    const plans = (await db.prepare('SELECT * FROM plans WHERE is_active = 1 ORDER BY sort_order ASC').all()).results;
    const settingsRows = (await db.prepare('SELECT key, value FROM settings').all()).results;
    const settings = Object.fromEntries(settingsRows.filter(r => !/(secret|token|password|api.?key|credential|private|webhook)/i.test(String(r.key))).map(r => [r.key, r.value]));
    const instCount = await db.prepare('SELECT COUNT(*) as c FROM institutes').first();
    const stuCount = await db.prepare('SELECT COUNT(*) as c FROM students').first();
    const maintenance_bypass = await hasMaintenanceBypass(request, env);
    return jsonRes({ plans, settings, maintenance_bypass, stats: { institutes: instCount?.c || 0, students: stuCount?.c || 0 } });
  }

  if (path === '/api/public/clear-maint-bypass' && method === 'POST') {
    return jsonRes({ ok: true }, 200, [`i360_maint_bypass=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${url.protocol === 'https:' ? '; Secure' : ''}`]);
  }

  if (path === '/api/public/client-error' && method === 'POST') {
    try {
      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      const allowed = await consumeRateLimit(db, `cerr::${ip}`, 15, 300);
      if (!allowed) return jsonRes({ ok: false }, 429);
      const b = await request.json();
      const sanitizeErr = (s) => String(s || '')
        .replace(/(bearer\s+)[a-z0-9._~+/=-]+/gi, '$1[REDACTED]')
        .replace(/(password|passwd|pwd|token|secret|cookie|authorization|i360_session|api_key)\s*[:=]\s*[^\s,;'"&}]+/gi, '$1=[REDACTED]')
        .trim();
      const msg = sanitizeErr(b.message).slice(0, 320);
      if (!msg) return jsonRes({ ok: true });
      const viewPath = `[${String(b.role || 'guest').slice(0, 20)}:${String(b.view || 'app').slice(0, 24)}/${String(b.tab || '').slice(0, 24)}] ${sanitizeErr(b.source).slice(0, 80)}:${Number(b.line || 0)}`;
      await db.prepare("INSERT INTO error_logs (path, method, message, actor_email) VALUES (?, 'CLIENT_JS', ?, ?)").bind(viewPath, msg, String(b.role || 'guest').slice(0, 40)).run();
      await notifyIssueAlert(db, 'Frontend JS Issue Detected', `Location: ${viewPath}\nError: ${msg.slice(0, 220)}`);
    } catch {}
    return jsonRes({ ok: true });
  }

  // --- v133: PUBLIC CUSTOM STUDENT DATA / BOARD REG FORM ---
  if (path === '/api/public/form' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    if (!code) return jsonRes({ error: 'Form code required.' }, 400);
    const form = await db.prepare('SELECT * FROM custom_forms WHERE upper(form_code) = ?').bind(code).first();
    if (!form) return jsonRes({ error: 'Form not found.' }, 404);
    const inst = await db.prepare('SELECT id, code, name_en, name_bn, type, address, phone, logo_data, status FROM institutes WHERE id = ?').bind(form.institute_id).first();
    if (!inst || inst.status === 'suspended' || inst.status === 'expired') return jsonRes({ error: 'This institution form is currently unavailable.' }, 403);
    const closed = Number(form.is_active) !== 1 || (form.deadline && form.deadline < todayISO());
    return jsonRes({ form, institute: inst, closed });
  }

  if (path === '/api/public/form-submit' && method === 'POST') {
    const fIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'fsub-ip:' + await sha256Hex(fIp), 15, 900)) return jsonRes({ error: 'Too many form submissions. Please wait 15 minutes.' }, 429);
    const mState = await getMaintenanceState(db);
    if (mState.active && !(await hasMaintenanceBypass(request, env))) return jsonRes({ error: mState.message, maintenance: true }, 503);
    const b = await request.json();
    const code = String(b.form_code || '').trim().toUpperCase();
    const form = await db.prepare('SELECT * FROM custom_forms WHERE upper(form_code) = ?').bind(code).first();
    if (!form) return jsonRes({ error: 'Form not found.' }, 404);
    if (Number(form.is_active) !== 1 || (form.deadline && form.deadline < todayISO())) {
      return jsonRes({ error: 'This form is closed or past its deadline.' }, 400);
    }
    const stName = String(b.student_name || '').trim().slice(0, 120);
    const clsName = String(b.class_name || form.target_class || '').trim().slice(0, 60);
    const roll = String(b.roll_no || '').trim().slice(0, 30);
    const phone = String(b.phone || '').trim().slice(0, 30);
    const stUid = String(b.student_uid || '').trim().toUpperCase().slice(0, 40);
    if (stName.length < 2) return jsonRes({ error: 'Student Name is required.' }, 400);
    if (clsName && roll) {
      const dupSub = await db.prepare(`SELECT id FROM custom_form_submissions WHERE form_id = ? AND lower(class_name) = lower(?) AND (roll_no = ? OR ltrim(roll_no, '0') = ltrim(?, '0')) AND status != 'rejected' LIMIT 1`)
        .bind(form.id, clsName, roll, roll).first();
      if (dupSub) {
        return jsonRes({ error: `A submission for ${clsName} (Roll ${roll}) is already recorded. Contact your institute office if a correction is needed.` }, 409);
      }
    }
    const fields = JSON.parse(form.fields_json || '[]');
    const rawAns = b.answers && typeof b.answers === 'object' ? b.answers : {};
    const cleanAns = {};
    for (const f of fields) {
      const k = String(f.key || f.label || '').trim();
      if (!k) continue;
      const val = String(rawAns[k] ?? '').trim();
      if (f.required && !val) return jsonRes({ error: `Required field missing: ${f.label}` }, 400);
      cleanAns[k] = f.type === 'photo' ? val.slice(0, 350000) : val.slice(0, 1000);
    }
    let matchedSt = null;
    if (stUid) {
      matchedSt = await db.prepare('SELECT id, student_uid FROM students WHERE institute_id = ? AND upper(student_uid) = ?').bind(form.institute_id, stUid).first();
    } else if (clsName && roll) {
      matchedSt = await db.prepare('SELECT id, student_uid FROM students WHERE institute_id = ? AND lower(class_name) = lower(?) AND (roll_no = ? OR ltrim(roll_no, "0") = ltrim(?, "0"))').bind(form.institute_id, clsName, roll, roll).first();
    }
    const ins = await db.prepare(`INSERT INTO custom_form_submissions (form_id, institute_id, student_id, student_uid, student_name, class_name, roll_no, phone, answers_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`)
      .bind(form.id, form.institute_id, matchedSt?.id || null, matchedSt?.student_uid || stUid, stName, clsName, roll, phone, JSON.stringify(cleanAns)).run();
    const subId = ins?.meta?.last_row_id || 0;
    return jsonRes({ ok: true, submission_id: subId, tracking_no: `${form.form_code}-${String(subId).padStart(4, '0')}` }, 201);
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const jwtSecret = String(env.JWT_SECRET || '').trim();
    if (jwtSecret.length < 32) return jsonRes({ error: 'Authentication is not configured. Set a random JWT_SECRET (at least 32 characters) in Cloudflare Worker Secrets.' }, 503);
    const body = await request.json();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '').trim();
    const providedGate = String(body.admin_gate || '').trim();
    const expectedGate = String(env.ADMIN_GATE || '').trim();
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const rlKey = `${ip}::${email}`;
    const ipLimitKey = 'login-ip:' + await sha256Hex(ip);
    const accountLimitKey = 'login-account:' + await sha256Hex(rlKey);
    if (!await consumeRateLimit(db, ipLimitKey, 30, 900) ||
        !await consumeRateLimit(db, accountLimitKey, 8, 900)) {
      return jsonRes({ error: 'Too many login attempts. Try again in 15 minutes.' }, 429);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const rl = await db.prepare('SELECT * FROM login_attempts WHERE key = ?').bind(rlKey).first();
    if (rl && rl.locked_until > nowSec) {
      return jsonRes({ error: 'Too many failed login attempts. Try again in 15 minutes.' }, 429);
    }
    const user = await db.prepare('SELECT * FROM users WHERE lower(email) = ?').bind(email).first();
    const valid = user ? await verifyPassword(password, user.password_hash) : false;
    if (user && user.access_expires_at && String(user.access_expires_at).trim()) {
      const expMs = Date.parse(user.access_expires_at);
      if (Number.isFinite(expMs) && Date.now() > expMs) {
        return jsonRes({ error: 'Temporary access has expired. Please contact the platform Owner to renew.' }, 403);
      }
    }
    if (user && user.role === 'superadmin' && (expectedGate.length < 16 || providedGate !== expectedGate)) {
      await logAudit(db, email || 'unknown', 'guest', 'UNAUTHORIZED_ADMIN_LOGIN_ATTEMPT', 'Missing or invalid secret gate', request);
      return jsonRes({ error: 'Invalid email or password.' }, 401);
    }
    if (!user || !valid) {
      const nextCount = (rl?.fail_count || 0) + 1;
      const lockUntil = nextCount >= 5 ? nowSec + 900 : 0;
      await db.prepare('INSERT INTO login_attempts (key, fail_count, locked_until) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET fail_count = excluded.fail_count, locked_until = excluded.locked_until')
        .bind(rlKey, nextCount, lockUntil).run();
      await logAudit(db, email || 'unknown', 'guest', 'LOGIN_FAILED', `Attempts: ${nextCount}`, request);
      return jsonRes({ error: 'Invalid email or password' }, 401);
    }
    if (user.status !== 'active') return jsonRes({ error: 'Account is suspended' }, 403);
    // Transparently upgrade legacy SHA-256 or lower-iteration hashes to 100,000-iteration PBKDF2
    const storedIterations = user.password_hash?.startsWith('pbkdf2$')
      ? Number(user.password_hash.split('$')[1] || 0)
      : 0;
    if (storedIterations < PASSWORD_HASH_ITERATIONS) {
      const upgradedHash = await hashPassword(password);
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(upgradedHash, user.id).run();
      user.password_hash = upgradedHash;
    }
    if (user.role !== 'superadmin' && Number(user.login_approved ?? 1) === 0) {
      await logAudit(db, email, user.role, 'FIRST_LOGIN_PENDING_APPROVAL', 'Awaiting Admin approval', request);
      if (user.institute_id) await logStaffActivity(db, user.institute_id, user, 'FIRST_LOGIN_REQUEST', 'First-time login requested — awaiting Admin approval', request);
      return jsonRes({ error: 'First-time login requires Admin approval. Please wait for your Admin to approve your account.' }, 403);
    }
    if (Number(user.totp_enabled || 0) === 1 && user.totp_secret) {
      const code2fa = String(body.totp_code || '').trim();
      if (!code2fa) {
        return jsonRes({ requires_2fa: true, message: 'Enter 6-digit Authenticator 2FA code.' }, 200);
      }
      let ok2fa = await verifyTotp(user.totp_secret, code2fa);
      if (!ok2fa && user.totp_backup_codes) {
        try {
          const normRec = code2fa.toUpperCase().replace(/[^A-Z0-9]/g, '');
          const recHash = await sha256Hex('i360_rec::' + normRec);
          const hashes = JSON.parse(user.totp_backup_codes || '[]');
          const idx = hashes.indexOf(recHash);
          if (idx !== -1) {
            hashes.splice(idx, 1);
            await db.prepare('UPDATE users SET totp_backup_codes = ? WHERE id = ?').bind(JSON.stringify(hashes), user.id).run();
            await logAudit(db, email, user.role, 'LOGIN_2FA_RECOVERY_USED', `Remaining codes: ${hashes.length}`, request);
            ok2fa = true;
          }
        } catch (_) {}
      }
      if (!ok2fa) {
        const nextCount = Number(rl?.fail_count || 0) + 1;
        const lockUntil = nextCount >= 5 ? nowSec + 900 : 0;
        await db.prepare('INSERT INTO login_attempts (key, fail_count, locked_until) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET fail_count = excluded.fail_count, locked_until = excluded.locked_until').bind(rlKey, nextCount, lockUntil).run();
        await logAudit(db, email, user.role, 'LOGIN_2FA_FAILED', 'Invalid TOTP or recovery code', request);
        return jsonRes({ error: 'Invalid 6-digit 2FA or recovery code. Please try again.' }, 401);
      }
    }
    if (user.role !== 'superadmin') {
      const mState = await getMaintenanceState(db);
      if (mState.active && !(await hasMaintenanceBypass(request, env))) {
        return jsonRes({ error: mState.message, maintenance: true, maintenance_eta: mState.eta }, 503);
      }
    }
    await db.prepare('DELETE FROM login_attempts WHERE key IN (?, ?, ?)')
      .bind(rlKey, ipLimitKey, accountLimitKey).run();
    let institute = null;
    if (user.institute_id) institute = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(user.institute_id).first();
    const token = await signToken({ uid: user.id, role: user.role, institute_id: user.institute_id }, env.JWT_SECRET);
    const nowIso = nowBdISO();
    const isNewDevice = Boolean(user.last_login_ip && user.last_login_ip !== ip);
    await db.prepare('UPDATE users SET last_login_at = ?, last_login_ip = ?, login_count = COALESCE(login_count, 0) + 1 WHERE id = ?').bind(nowIso, ip, user.id).run();
    if (isNewDevice) {
      await logAudit(db, user.email, user.role, 'NEW_DEVICE_LOGIN', `New IP detected: ${user.last_login_ip} -> ${ip}`, request);
      if (user.institute_id) await logStaffActivity(db, user.institute_id, user, 'NEW_DEVICE_LOGIN', `Alert: Logged in from new IP/device (${ip})`, request);
    }
    await logAudit(db, user.email, user.role, 'LOGIN_SUCCESS', institute ? institute.code : 'SUPERADMIN', request);
    if (user.institute_id) await logStaffActivity(db, user.institute_id, user, 'LOGIN', `Logged in (${user.role})`, request);
    const csrfTok = genApiKey('csrf_');
    const isHttps = url.protocol === 'https:';
    const extraHeaders = makeSessionCookies(token, csrfTok, isHttps);
    if (user.role === 'superadmin') {
      const bypassTok = await signToken({ maint_bypass: true, uid: user.id }, env.JWT_SECRET, 7200);
      extraHeaders.push(`i360_maint_bypass=${encodeURIComponent(bypassTok)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200${isHttps ? '; Secure' : ''}`);
    }
    return jsonRes({ csrf_token: csrfTok, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, staff_uid: user.staff_uid || '', designation: user.designation || '', assigned_class: user.assigned_class || 'ALL', institute_id: user.institute_id, totp_enabled: Number(user.totp_enabled || 0) }, institute }, 200, extraHeaders);
  }

  if (path === '/api/public/partner-apply' && method === 'POST') {
    const pIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'partner-apply-ip:' + await sha256Hex(pIp), 6, 900)) {
      return jsonRes({ error: 'Too many applications. Please try again in 15 minutes.' }, 429);
    }
    const b = await request.json();
    const name = String(b.name || '').trim().slice(0, 120);
    const phone = String(b.phone || '').trim().slice(0, 30);
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
    const district = String(b.district || '').trim().slice(0, 80);
    const organization = String(b.organization || '').trim().slice(0, 140);
    const nidNumber = String(b.nid_number || '').trim().slice(0, 40);
    const nidDocData = String(b.nid_doc_data || '').trim();
    const payoutMethod = ['bKash', 'Nagad', 'Rocket', 'Bank'].includes(String(b.payout_method || '')) ? String(b.payout_method) : 'bKash';
    const payoutAccount = String(b.payout_account || '').trim().slice(0, 140);
    const tier = String(b.tier || 'reseller') === 'referral' ? 'referral' : 'reseller';
    const rate = tier === 'referral' ? 20 : 30;
    const agreed = b.agreement_accepted === true || b.agreement_accepted === 'true' || b.agreement_accepted === 1;
    const signatureData = String(b.signature_data || '').trim();

    if (name.length < 2) return jsonRes({ error: 'Full name is required.' }, 400);
    if (phone.length < 10) return jsonRes({ error: 'Valid mobile / WhatsApp number is required.' }, 400);
    if (nidNumber.length < 10) return jsonRes({ error: 'Valid NID number (10-17 digits) is required for KYC.' }, 400);
    if (!payoutAccount) return jsonRes({ error: 'Payout account (bKash/Nagad/Bank) is required.' }, 400);
    if (!agreed) return jsonRes({ error: 'You must read and accept the Institute360 Partner Agreement.' }, 400);
    const safeImgRe = /^data:image\/(png|jpeg|jpg|webp);base64,/i;
    if (!safeImgRe.test(signatureData)) return jsonRes({ error: 'Valid PNG/JPEG digital signature is required to sign the agreement.' }, 400);
    if (signatureData.length > 250000) return jsonRes({ error: 'Signature image is too large.' }, 400);
    if (nidDocData && (!safeImgRe.test(nidDocData) || nidDocData.length > 500000)) {
      return jsonRes({ error: 'NID photo must be a valid PNG/JPEG/WebP image under 450KB.' }, 400);
    }
    const existingPhone = await db.prepare('SELECT id, code, status FROM partners WHERE phone = ?').bind(phone).first();
    if (existingPhone) return jsonRes({ error: `A partner application with this phone already exists (Code: ${existingPhone.code}, Status: ${existingPhone.status}).` }, 409);

    const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 5) || 'PTR';
    let code = `PTR-${slug}${Math.floor(10 + Math.random() * 90)}`;
    for (let i = 0; i < 10; i++) {
      const dup = await db.prepare('SELECT id FROM partners WHERE upper(code) = ?').bind(code).first();
      if (!dup) break;
      code = `PTR-${slug}${Math.floor(100 + Math.random() * 900)}`;
    }
    const acceptedAt = new Date().toISOString();
    const ins = await db.prepare(`INSERT INTO partners (code, name, phone, email, district, organization, nid_number, nid_doc_data, payout_method, payout_account, commission_rate, tier, agreement_version, agreement_accepted, agreement_accepted_at, signature_data, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1.0', 1, ?, ?, 'pending')`)
      .bind(code, name, phone, email, district, organization, nidNumber, nidDocData, payoutMethod, payoutAccount, rate, tier, acceptedAt, signatureData).run();
    try {
      await sendOwnerAlert(db, 'New Partner KYC & Agreement Signed', `Name: ${name}\nCode: ${code}\nPhone: ${phone}\nDistrict: ${district}\nTier: ${tier} (${rate}%)\nNID: ${nidNumber}\nStatus: Pending Approval`);
    } catch {}
    return jsonRes({ ok: true, partner_id: ins.meta?.last_row_id, code, status: 'pending', commission_rate: rate });
  }

  if (path === '/api/auth/signup-institute' && method === 'POST') {
    const suIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'signup-ip:' + await sha256Hex(suIp), 5, 900)) {
      return jsonRes({ error: 'Too many signup attempts. Please try again in 15 minutes.' }, 429);
    }
    const b = await request.json();
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
    const rawPass = String(b.password || '').trim();
    if (!email || !rawPass || !b.name_en) return jsonRes({ error: 'Institution name, email, and password are required.' }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonRes({ error: 'Please enter a valid email address.' }, 400);
    if (rawPass.length < 8) return jsonRes({ error: 'Password must be at least 8 characters.' }, 400);
    const termsAccepted = b.terms_accepted === true || b.terms_accepted === 'true' || b.terms_accepted === 'on' || b.terms_accepted === 1;
    if (!termsAccepted) return jsonRes({ error: 'Please accept the Institute360 Terms of Service & Data Privacy Policy.' }, 400);
    const exists = await db.prepare('SELECT id FROM users WHERE lower(email) = ?').bind(email).first();
    if (exists) return jsonRes({ error: 'This email is already registered.' }, 409);

    const plan = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(Number(b.plan_id) || 1).first();
    const validTypes = ['school', 'college', 'combined', 'alia', 'qawmi', 'alia_qawmi'];
    const instType = validTypes.includes(b.type) ? b.type : 'school';
    const prefixMap = { school: 'SCH', college: 'CLG', combined: 'CMB', alia: 'ALI', qawmi: 'QWM', alia_qawmi: 'MAD' };
    const prefix = prefixMap[instType] || 'SCH';
    let code = `${prefix}${Math.floor(1000 + Math.random() * 9000)}`;
    for (let tries = 0; tries < 10; tries++) {
      const dupC = await db.prepare('SELECT id FROM institutes WHERE upper(code) = ?').bind(code).first();
      if (!dupC) break;
      code = `${prefix}${Math.floor(10000 + Math.random() * 90000)}`;
    }
    const today = todayISO();
    const hasPayment = Boolean(b.trx_id && String(b.trx_id).trim());
    if (hasPayment && await isDuplicateTrxId(db, b.trx_id)) return jsonRes({ error: 'This Transaction ID has already been used.' }, 409);
    const status = hasPayment ? 'pending' : 'trial';
    const subEnd = hasPayment ? addDaysISO(today, 3) : addDaysISO(today, 14);
    const apiKey = genApiKey();

    let validRefCode = '';
    const rawRef = String(b.referred_by || '').trim().toUpperCase().slice(0, 40);
    if (rawRef) {
      const refPartner = await db.prepare("SELECT code FROM partners WHERE upper(code) = ? AND status = 'active'").bind(rawRef).first();
      if (refPartner) validRefCode = refPartner.code;
    }
    const intEnabled = (String(plan?.code || '').toLowerCase() === 'enterprise' || status === 'trial') ? 1 : 0;
    const instRes = await db.prepare(`INSERT INTO institutes (code, name_en, name_bn, type, eiin, phone, email, address, division, principal_name, principal_title, plan_id, billing_cycle, status, subscription_start, subscription_end, api_key, allowed_domains, integration_enabled, referred_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '*', ${intEnabled}, ?)`)
      .bind(code, String(b.name_en).trim(), String(b.name_bn || b.name_en).trim(), instType, String(b.eiin || '').trim(), String(b.phone || '').trim(), email, String(b.address || '').trim(), String(b.division || 'Chattogram').trim(), String(b.principal_name || 'Admin').trim(), instType === 'alia_qawmi' ? 'Principal / Muhtamim (অধ্যক্ষ / মুহতামিম)' : instType === 'qawmi' ? 'Muhtamim (মুহতামিম)' : (instType === 'alia' || instType === 'college' || instType === 'combined') ? 'Principal (অধ্যক্ষ)' : 'Headmaster / Principal', plan ? plan.id : 1, b.billing_cycle === 'yearly' ? 'yearly' : 'monthly', status, today, subEnd, apiKey, validRefCode).run();
    const instId = instRes.meta.last_row_id;

    const passHash = await hashPassword(b.password);
    await logAudit(db, email, 'admin', 'INSTITUTE_SIGNUP_TERMS_ACCEPTED', `${code} | Terms v1.0 accepted`, request);
    const userRes = await db.prepare(`INSERT INTO users (institute_id, role, name, email, phone, password_hash, login_approved) VALUES (?, 'admin', ?, ?, ?, ?, 0)`)
      .bind(instId, String(b.principal_name || b.name_en).trim(), email, String(b.phone || '').trim(), passHash).run();

    let promoTag = '';
    if (hasPayment) {
      let baseAmount = b.billing_cycle === 'yearly' ? (plan?.price_yearly || 15000) : (plan?.price_monthly || 1500);
      if (b.promo_code && String(b.promo_code).trim()) {
        const pr = await validatePromoCode(db, b.promo_code, baseAmount, plan?.code || 'starter');
        if (pr.ok) {
          baseAmount = pr.final_base;
          promoTag = `[PROMO:${pr.code} -৳${pr.discount_amount}] `;
          await db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ?').bind(pr.promo.id).run();
        }
      }
      const pct = await getOnlineChargePct(db);
      const calc = calcOnlinePayment(baseAmount, pct);
      const pRef = genPayRef('SUB');
      await db.prepare(`INSERT INTO payments (payment_ref, institute_id, user_id, payment_category, plan_id, billing_cycle, base_amount, charge_percent, charge_amount, total_amount, method, trx_id, sender_phone, status, note) VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'under_review', ?)`)
        .bind(pRef, instId, userRes.meta?.last_row_id || null, plan ? plan.id : 1, b.billing_cycle === 'yearly' ? 'yearly' : 'monthly', calc.base_amount, calc.charge_percent, calc.charge_amount, calc.total_amount, String(b.payment_method || 'bKash'), String(b.trx_id).trim(), String(b.sender_phone || b.phone || ''), `${promoTag}Initial signup | Base ৳${calc.base_amount} + ${calc.charge_percent}% (৳${calc.charge_amount}) = ৳${calc.total_amount}`).run();
      await db.prepare(`INSERT INTO subscription_payments (institute_id, plan_id, billing_cycle, amount, method, trx_id, sender_phone, note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`)
        .bind(instId, plan ? plan.id : 1, b.billing_cycle === 'yearly' ? 'yearly' : 'monthly', calc.total_amount, String(b.payment_method || 'bKash'), String(b.trx_id).trim(), String(b.sender_phone || b.phone || ''), `${promoTag}Initial signup (+${calc.charge_percent}% online charge)`).run();
    }

    const institute = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(instId).first();
    await logAudit(db, email, 'admin', 'SIGNUP_PENDING_FIRST_LOGIN', `Institute ${code}`, request);
    await sendOwnerAlert(db, 'New Institute Registration', `Institute: ${b.name_en} (${code})\nType: ${b.type || 'school'}\nPhone: ${b.phone || '-'} | Email: ${email}\nTrxID: ${b.trx_id || '14-Day Free Trial'}`);
    return jsonRes({ ok: true, pending_approval: true, institute_code: code, message: 'Registration submitted! Your account is pending verification & approval from Institute360.', institute }, 201);
  }

  if (path === '/api/public/promo-check' && method === 'GET') {
    const pIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'promo-ip:' + await sha256Hex(pIp), 15, 900)) return jsonRes({ error: 'Too many promo checks. Try again later.' }, 429);
    const code = url.searchParams.get('code') || '';
    const amount = Number(url.searchParams.get('amount') || 0);
    const planCode = url.searchParams.get('plan_code') || '';
    const res = await validatePromoCode(db, code, amount, planCode);
    if (!res.ok) return jsonRes({ error: res.error }, 400);
    const pct = await getOnlineChargePct(db);
    const calc = calcOnlinePayment(res.final_base, pct);
    return jsonRes({ ok: true, code: res.code, applicable_plan: res.applicable_plan, discount_type: res.discount_type, discount_value: res.discount_value, discount_amount: res.discount_amount, final_base: res.final_base, note: res.promo.note || '', ...calc });
  }

  if (path === '/api/public/inquiry' && method === 'POST') {
    const iIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'inq-ip:' + await sha256Hex(iIp), 6, 900)) return jsonRes({ error: 'Too many inquiry submissions. Please wait 15 minutes.' }, 429);
    const b = await request.json();
    if (!b.name || !b.phone) return jsonRes({ error: 'Name and phone are required.' }, 400);
    await db.prepare(`INSERT INTO lead_inquiries (inquiry_type, name, institute_name, phone, division, message, status) VALUES (?, ?, ?, ?, ?, ?, 'new')`)
      .bind(b.inquiry_type || 'demo', String(b.name).trim(), String(b.institute_name || '').trim(), String(b.phone).trim(), String(b.division || 'Chattogram'), String(b.message || '').trim()).run();
    await sendOwnerAlert(db, `New Lead (${String(b.inquiry_type || 'demo').toUpperCase()})`, `Name: ${String(b.name).trim()}\nInstitute: ${String(b.institute_name || '-').trim()}\nPhone: ${String(b.phone).trim()} (${String(b.division || 'Chattogram')})\nNote: ${String(b.message || '-').trim().slice(0, 180)}`);
    return jsonRes({ ok: true }, 201);
  }

  if (path === '/api/public/student-fee-pay' && method === 'POST') {
    const b = await request.json();
    const inst = await db.prepare('SELECT id, status, fee_charge_percent, fee_payment_mode FROM institutes WHERE upper(code) = ?').bind(String(b.institute_code || '').trim().toUpperCase()).first();
    if (!inst || inst.status === 'suspended' || inst.status === 'expired') return jsonRes({ error: 'Institute inactive' }, 403);
    const st = await db.prepare('SELECT id FROM students WHERE id = ? AND institute_id = ?').bind(Number(b.student_id), inst.id).first();
    if (!st) return jsonRes({ error: 'Student not found' }, 404);
    const amount = Number(b.amount || 0);
    if (amount <= 0 || !b.trx_id) return jsonRes({ error: 'Valid amount and Transaction ID are required.' }, 400);
    if (await isDuplicateTrxId(db, b.trx_id)) return jsonRes({ error: 'This Transaction ID has already been used. Duplicate Transaction IDs are not allowed.' }, 409);
    if (inst.fee_payment_mode === 'offline_only') return jsonRes({ error: 'Online fee payment is disabled by this institution. Please pay at the office.' }, 403);
    const pct = (inst.fee_charge_percent !== null && inst.fee_charge_percent !== undefined) ? Number(inst.fee_charge_percent) : await getOnlineChargePct(db);
    const calc = calcOnlinePayment(amount, pct);
    const pRef = `PAY-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    await db.prepare(`INSERT INTO payments (payment_ref, institute_id, student_id, payment_category, base_amount, charge_percent, charge_amount, total_amount, method, trx_id, sender_phone, status, note) VALUES (?, ?, ?, 'student_fee', ?, ?, ?, ?, ?, ?, ?, 'under_review', ?)`)
      .bind(pRef, inst.id, st.id, calc.base_amount, calc.charge_percent, calc.charge_amount, calc.total_amount, b.method || 'bKash', String(b.trx_id).trim(), String(b.sender_phone || '').trim(), `Base ৳${calc.base_amount} + ${calc.charge_percent}% (৳${calc.charge_amount}) = ৳${calc.total_amount}`).run();
    const note = `Portal TrxID: ${String(b.trx_id).trim()} | Sender: ${String(b.sender_phone || '').trim()}`;
    if (b.pay_all_due === '1' || b.pay_all_due === true) {
      const dues = (await db.prepare('SELECT id, receipt_no FROM fees WHERE institute_id = ? AND student_id = ? AND status IN ("due","unpaid","partial") AND due_amount > 0').bind(inst.id, st.id).all()).results;
      if (dues.length) {
        for (const df of dues) {
          await db.prepare('UPDATE fees SET method = ?, status = "pending_verify", note = ? WHERE id = ? AND institute_id = ?')
            .bind(b.method || 'bKash', `Combined Pay All Due (৳${amount}) | ${note}`, df.id, inst.id).run();
        }
        return jsonRes({ ok: true, count: dues.length, receipt_no: dues[0].receipt_no }, 200);
      }
    }
    if (b.fee_id) {
      const existing = await db.prepare('SELECT id, receipt_no FROM fees WHERE id = ? AND institute_id = ? AND student_id = ?').bind(Number(b.fee_id), inst.id, st.id).first();
      if (existing) {
        await db.prepare('UPDATE fees SET method = ?, status = "pending_verify", note = ? WHERE id = ? AND institute_id = ?')
          .bind(b.method || 'bKash', note, existing.id, inst.id).run();
        return jsonRes({ ok: true, receipt_no: existing.receipt_no }, 200);
      }
    }
    const rcp = `RCP-${Date.now().toString().slice(-6)}`;
    await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date, note) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'pending_verify', ?, ?)`)
      .bind(inst.id, rcp, st.id, b.fee_type || 'tuition', b.month_label || 'Monthly Fee', amount, amount, b.method || 'bKash', todayISO(), note).run();
    return jsonRes({ ok: true, receipt_no: rcp }, 201);
  }

  if (path === '/api/public/resolve-host' && method === 'GET') {
    const host = String(url.searchParams.get('host') || url.hostname || '').trim().toLowerCase();
    if (!host || host.endsWith('.workers.dev') || host === 'localhost' || host === '127.0.0.1') {
      return jsonRes({ matched: false });
    }
    const exact = await db.prepare('SELECT code, name_en FROM institutes WHERE lower(custom_domain) = ?').bind(host).first();
    if (exact) return jsonRes({ matched: true, code: exact.code, name_en: exact.name_en });
    const sub = host.split('.')[0].toUpperCase();
    if (sub && sub !== 'WWW' && sub !== 'APP') {
      const bySub = await db.prepare('SELECT code, name_en FROM institutes WHERE upper(code) = ?').bind(sub).first();
      if (bySub) return jsonRes({ matched: true, code: bySub.code, name_en: bySub.name_en });
    }
    return jsonRes({ matched: false });
  }

  if (path === '/api/public/verify-certificate' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const uid = String(url.searchParams.get('uid') || '').trim();
    if (!code || !uid) return jsonRes({ valid: false, error: 'Missing institute code or student ID.' }, 400);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'certificate-ip:' + await sha256Hex(ip), 30, 900)) return jsonRes({ valid: false, error: 'Too many verification requests. Try again later.' }, 429);
    const inst = await db.prepare('SELECT id, code, name_en, name_bn, address, phone, eiin, principal_name, principal_title FROM institutes WHERE upper(code) = ?').bind(code).first();
    if (!inst) return jsonRes({ valid: false, error: 'Institution not found.' }, 404);
    const st = await db.prepare('SELECT id, student_uid, name, father_name, class_name, section, roll_no, admission_date, status FROM students WHERE institute_id = ? AND upper(student_uid) = upper(?)').bind(inst.id, uid).first();
    if (!st) return jsonRes({ valid: false, error: 'Official student certificate record not found.' }, 404);
    return jsonRes({ valid: true, institute: inst, student: st });
  }

  if (path === '/api/public/verify-marksheet' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const uid = String(url.searchParams.get('uid') || '').trim();
    if (!code || !uid) return jsonRes({ valid: false, error: 'Missing institute code or student ID.' }, 400);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'marksheet-ip:' + await sha256Hex(ip), 30, 900)) return jsonRes({ valid: false, error: 'Too many verification requests. Try again later.' }, 429);
    const inst = await db.prepare('SELECT id, code, name_en, name_bn, address, phone FROM institutes WHERE upper(code) = ?').bind(code).first();
    if (!inst) return jsonRes({ valid: false, error: 'Institution not found.' }, 404);
    const st = await db.prepare('SELECT id, student_uid, name, class_name, section, roll_no FROM students WHERE institute_id = ? AND upper(student_uid) = upper(?)').bind(inst.id, uid).first();
    if (!st) return jsonRes({ valid: false, error: 'Student marksheet record not found.' }, 404);
    const marks = (await db.prepare(`SELECT m.subject, m.full_marks, m.obtained_marks, m.grade, m.gpa, e.title_en, e.title_bn, e.academic_year FROM marks m LEFT JOIN exams e ON m.exam_id = e.id WHERE m.institute_id = ? AND m.student_id = ? AND lower(COALESCE(e.status, 'published')) = 'published' ORDER BY m.id ASC`).bind(inst.id, st.id).all()).results;
    if (!marks.length) return jsonRes({ valid: false, error: 'No published exam marks found for this student.' }, 404);
    const totalObt = marks.reduce((a, m) => a + Number(m.obtained_marks || 0), 0);
    const totalFull = marks.reduce((a, m) => a + Number(m.full_marks || 100), 0);
    const failed = marks.some(m => String(m.grade || '').toUpperCase() === 'F');
    const gpa = failed ? '0.00' : (marks.reduce((a, m) => a + Number(m.gpa || 0), 0) / marks.length).toFixed(2);
    return jsonRes({
      valid: true,
      institute: inst,
      student: st,
      exam_title: marks[0].title_en || marks[0].title_bn || 'Academic Transcript',
      marks,
      total_obtained: totalObt,
      total_full: totalFull,
      gpa,
      status: failed ? 'FAILED' : 'PASSED'
    });
  }

  if (path === '/api/public/verify-receipt' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const rcp = String(url.searchParams.get('rcp') || '').trim().toUpperCase();
    if (!code || !rcp) return jsonRes({ valid: false, error: 'Missing institute code or receipt number.' }, 400);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!await consumeRateLimit(db, 'receipt-ip:' + await sha256Hex(ip), 30, 900)) return jsonRes({ valid: false, error: 'Too many verification requests. Try again later.' }, 429);
    const inst = await db.prepare('SELECT id, code, name_en, name_bn, address, phone FROM institutes WHERE upper(code) = ?').bind(code).first();
    if (!inst) return jsonRes({ valid: false, error: 'Institution not found.' }, 404);
    const fee = await db.prepare('SELECT f.id, f.receipt_no, f.fee_type, f.month_label, f.amount, f.paid_amount, f.due_amount, f.method, f.status, f.paid_date, s.name as student_name, s.class_name, s.roll_no, s.student_uid FROM fees f LEFT JOIN students s ON f.student_id = s.id WHERE f.institute_id = ? AND upper(f.receipt_no) = ?').bind(inst.id, rcp).first();
    if (fee) return jsonRes({ valid: true, record_type: 'fee', institute: inst, record: fee });
    const don = await db.prepare('SELECT id, receipt_no, donor_name, fund_type, amount, method, donation_date FROM donations WHERE institute_id = ? AND upper(receipt_no) = ?').bind(inst.id, rcp).first();
    if (don) return jsonRes({ valid: true, record_type: 'donation', institute: inst, record: don });
    return jsonRes({ valid: false, error: 'Receipt number not found in official Institute360 records.' }, 404);
  }

  if (path === '/api/public/portal-lookup' && method === 'POST') {
    const b = await request.json();
    const instCode = String(b.institute_code || '').trim().toUpperCase();
    const studentKey = String(b.student_uid || '').trim();
    const phone = String(b.phone || '').trim();
    if (!phone || !instCode || !studentKey) return jsonRes({ error: 'Institute code, student ID/roll and guardian phone are required.' }, 400);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipKey = 'portal-ip:' + await sha256Hex(ip);
    const lookupKey = 'portal:' + await sha256Hex(`${ip}|${instCode}|${studentKey}|${phone}`);
    if (!await consumeRateLimit(db, ipKey, 30, 900) || !await consumeRateLimit(db, lookupKey, 8, 900)) return jsonRes({ error: 'Too many lookup attempts. Please try again after 15 minutes.' }, 429);
    const inst = await db.prepare('SELECT * FROM institutes WHERE upper(code) = ?').bind(instCode).first();
    if (!inst) return jsonRes({ error: 'Institute code not found' }, 404);
    if (inst.status === 'suspended' || inst.status === 'expired') return jsonRes({ error: 'This institution portal is currently inactive.' }, 403);
    const classFilter = String(b.class_name || '').trim();
    let student = await db.prepare('SELECT * FROM students WHERE institute_id = ? AND upper(student_uid) = upper(?) AND (guardian_phone = ? OR phone = ?) LIMIT 1')
      .bind(inst.id, studentKey, phone, phone).first();
    if (!student) {
      student = classFilter
        ? await db.prepare('SELECT * FROM students WHERE institute_id = ? AND roll_no = ? AND class_name = ? AND (guardian_phone = ? OR phone = ?) LIMIT 1').bind(inst.id, studentKey, classFilter, phone, phone).first()
        : await db.prepare('SELECT * FROM students WHERE institute_id = ? AND roll_no = ? AND (guardian_phone = ? OR phone = ?) ORDER BY id DESC LIMIT 1').bind(inst.id, studentKey, phone, phone).first();
    }
    if (!student) return jsonRes({ error: 'Student record not found.' }, 404);
    const attendance = safePublicAttendance((await db.prepare('SELECT id, class_name, att_date, status FROM attendance WHERE institute_id = ? AND target_type = "student" AND target_id = ? ORDER BY att_date DESC LIMIT 30').bind(inst.id, student.id).all()).results);
    const fees = (await db.prepare('SELECT id, receipt_no, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date FROM fees WHERE institute_id = ? AND student_id = ? ORDER BY id DESC LIMIT 20').bind(inst.id, student.id).all()).results;
    const marks = (await db.prepare('SELECT m.id, m.exam_id, m.subject, m.full_marks, m.obtained_marks, m.grade, m.gpa, m.is_optional, e.title_en, e.title_bn, e.term FROM marks m LEFT JOIN exams e ON m.exam_id = e.id WHERE m.institute_id = ? AND m.student_id = ? ORDER BY m.id DESC').bind(inst.id, student.id).all()).results;
    const hifz = (await db.prepare('SELECT id, record_date, current_para, sabak, sabki, amokhta, quality FROM hifz_progress WHERE institute_id = ? AND student_id = ? ORDER BY record_date DESC LIMIT 20').bind(inst.id, student.id).all()).results;
    const notices = (await db.prepare('SELECT id, title, body, audience, notice_date, is_pinned FROM notices WHERE institute_id = ? AND audience IN ("all","parents","students") ORDER BY is_pinned DESC, id DESC LIMIT 10').bind(inst.id).all()).results;
    const routines = (await db.prepare('SELECT id, class_name, section, shift_name, day_name, period_no, time_slot, subject, teacher_name, room_no FROM routines WHERE institute_id = ? AND class_name = ? ORDER BY day_name, period_no').bind(inst.id, student.class_name).all()).results;
    const homework = (await db.prepare('SELECT id, class_name, section, subject, title, details, due_date, teacher_name FROM homework WHERE institute_id = ? AND class_name = ? ORDER BY id DESC LIMIT 15').bind(inst.id, student.class_name).all()).results;
    return jsonRes({ institute: { id: inst.id, code: inst.code, name_en: inst.name_en, name_bn: inst.name_bn, type: inst.type, phone: inst.phone, address: inst.address, fee_payment_info: inst.fee_payment_info || ('bKash / Nagad: ' + (inst.phone || 'Contact Office')), online_charge_percent: (inst.fee_charge_percent !== null && inst.fee_charge_percent !== undefined) ? Number(inst.fee_charge_percent) : await getOnlineChargePct(db), fee_payment_mode: inst.fee_payment_mode || 'manual', fee_payment_methods: inst.fee_payment_methods || 'bKash,Nagad,Rocket,Bank' }, student: safePublicStudent(student), attendance, fees, marks, hifz, notices, routines, homework });
  }

  // --- PAYMENT WEBHOOK: signed custom providers OR SSLCommerz server-side validation ---
  if (path === '/api/payments/webhook' && method === 'POST') {
    const rawBody = await request.text();
    const contentType = String(request.headers.get('Content-Type') || '').toLowerCase();
    let b = {};
    try {
      if (contentType.includes('application/x-www-form-urlencoded')) b = Object.fromEntries(new URLSearchParams(rawBody));
      else b = JSON.parse(rawBody || '{}');
    } catch { return jsonRes({ error: 'Invalid payment webhook payload.' }, 400); }

    const sig = request.headers.get('X-Webhook-Signature') || request.headers.get('X-Gateway-Signature') || '';
    const secret = env.PAYMENT_WEBHOOK_SECRET || env.PAYMENT_GATEWAY_SECRET || '';
    let verified = false;
    let verifiedPayment = null;

    if (sig && secret) {
      verified = await verifyWebhookHmac(rawBody, sig, secret);
      if (!verified) {
        await logAudit(db, 'webhook', 'system', 'WEBHOOK_INVALID_SIGNATURE', 'Rejected tampered webhook', request);
        return jsonRes({ error: 'Invalid webhook signature.' }, 401);
      }
    } else if (b.val_id && env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASS) {
      const validationHost = env.SSLCOMMERZ_SANDBOX === '1' ? 'https://sandbox.sslcommerz.com' : 'https://securepay.sslcommerz.com';
      const validationUrl = new URL(`${validationHost}/validator/api/validationserverAPI.php`);
      validationUrl.searchParams.set('val_id', String(b.val_id));
      validationUrl.searchParams.set('store_id', String(env.SSLCOMMERZ_STORE_ID));
      validationUrl.searchParams.set('store_passwd', String(env.SSLCOMMERZ_STORE_PASS));
      validationUrl.searchParams.set('v', '1');
      validationUrl.searchParams.set('format', 'json');
      try {
        const validationResponse = await fetch(validationUrl.toString(), { method: 'GET' });
        const validation = await validationResponse.json();
        const providerStatus = String(validation.status || '').toUpperCase();
        const validStatuses = ['VALID', 'VALIDATED'];
        const callbackRef = String(b.tran_id || '').trim();
        const verifiedRef = String(validation.tran_id || '').trim();
        const validAmount = Number(validation.amount);
        const callbackAmount = Number(b.amount);
        if (!validationResponse.ok || !validStatuses.includes(providerStatus) || !callbackRef || callbackRef !== verifiedRef || !Number.isFinite(validAmount) || !Number.isFinite(callbackAmount) || Math.round(validAmount * 100) !== Math.round(callbackAmount * 100) || String(validation.currency || '').toUpperCase() !== 'BDT') {
          await logAudit(db, 'webhook', 'system', 'SSLCOMMERZ_VALIDATION_FAILED', `Rejected validation for ${callbackRef || 'unknown reference'}`, request);
          return jsonRes({ error: 'SSLCommerz server-side transaction validation failed.' }, 409);
        }
        verified = true;
        verifiedPayment = validation;
        b = { ...b, payment_ref: verifiedRef, trx_id: String(validation.bank_tran_id || validation.val_id || b.val_id), amount: validAmount, currency: validation.currency, status: 'paid' };
      } catch (error) {
        await logAudit(db, 'webhook', 'system', 'SSLCOMMERZ_VALIDATION_ERROR', String(error?.message || error), request);
        return jsonRes({ error: 'Unable to validate payment with SSLCommerz.' }, 502);
      }
    }
    if (!verified) return jsonRes({ error: 'A valid webhook signature or SSLCommerz validation credentials are required.' }, 503);

    const ref = String(b.payment_ref || b.tran_id || '').trim();
    const trx = String(b.trx_id || b.bank_tran_id || b.val_id || '').trim();
    const requestedStatus = String(b.status || '').toLowerCase();
    const nextStatus = verifiedPayment ? 'paid' : requestedStatus;
    const allowedStatuses = ['pending', 'paid', 'failed', 'refunded', 'under_review'];
    if (!allowedStatuses.includes(nextStatus)) return jsonRes({ error: 'Invalid payment status.' }, 400);
    const pmt = ref ? await db.prepare('SELECT * FROM payments WHERE payment_ref = ?').bind(ref).first()
                    : (trx ? await db.prepare('SELECT * FROM payments WHERE lower(trx_id) = lower(?)').bind(trx).first() : null);
    if (!pmt) return jsonRes({ error: 'Payment record not found.' }, 404);
    if (nextStatus === 'paid') {
      const paidAmount = Number(b.amount ?? b.total_amount);
      const expectedAmount = Number(pmt.total_amount);
      if (!trx || !Number.isFinite(paidAmount) || Math.round(paidAmount * 100) !== Math.round(expectedAmount * 100)) {
        await logAudit(db, 'webhook', 'system', 'WEBHOOK_PAYMENT_MISMATCH', `${pmt.payment_ref}: amount or transaction id mismatch`, request);
        return jsonRes({ error: 'Payment amount or transaction ID does not match the pending payment.' }, 409);
      }
      if (b.currency && String(b.currency).toUpperCase() !== 'BDT') return jsonRes({ error: 'Unsupported payment currency.' }, 400);
      if (pmt.status === 'paid') return jsonRes({ ok: true, payment_ref: pmt.payment_ref, status: 'paid', duplicate: true });
    }
    if (trx && (!pmt.trx_id || pmt.trx_id.toLowerCase() !== trx.toLowerCase())) {
      if (await isDuplicateTrxId(db, trx)) return jsonRes({ error: 'Duplicate Transaction ID rejected.' }, 409);
    }
    await db.prepare('UPDATE payments SET status = ?, trx_id = COALESCE(NULLIF(?, ""), trx_id), gateway_payload = ?, reviewed_by = "webhook", reviewed_at = ? WHERE id = ?')
      .bind(nextStatus, trx, JSON.stringify(verifiedPayment || b).slice(0, 2000), todayISO(), pmt.id).run();
    if (nextStatus === 'paid') {
      const updated = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(pmt.id).first();
      await applyPaymentSideEffectsOnce(db, updated);
    }
    await logAudit(db, 'webhook', 'system', 'PAYMENT_WEBHOOK_' + nextStatus.toUpperCase(), `${pmt.payment_ref} (${trx || 'no-trx'})`, request);
    return jsonRes({ ok: true, payment_ref: pmt.payment_ref, status: nextStatus });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    return jsonRes({ ok: true }, 200, clearSessionCookies(url.protocol === 'https:'));
  }

  // --- AUTHENTICATED ROUTES ---
  if (typeof env.JWT_SECRET !== 'string' || env.JWT_SECRET.length < 32) return jsonRes({ error: 'Authentication is not configured. Set JWT_SECRET in Cloudflare Worker Secrets.' }, 503);
  const user = await getAuthUser(request, env);
  if (!user) return jsonRes({ error: 'Unauthorized. Please login again.' }, 401);

  // CSRF Protection: Cookie-authenticated state-changing requests must send matching X-CSRF-Token header
  if (user._viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const cookies = parseCookies(request);
    const origin = request.headers.get('Origin');
    const originAllowed = Boolean(origin) && (() => { try { return new URL(origin).origin === url.origin; } catch { return false; } })();
    const csrfHdr = String(request.headers.get('X-CSRF-Token') || '').trim();
    if (!originAllowed || !cookies.i360_csrf || !csrfHdr || csrfHdr !== cookies.i360_csrf) {
      await logAudit(db, user.email, user.role, 'CSRF_BLOCKED', `${method} ${path}`, request);
      return jsonRes({ error: 'Security check failed (Invalid CSRF token). Please refresh and try again.' }, 403);
    }
  }

  if (path === '/api/auth/2fa/setup' && method === 'POST') {
    const secret = generateBase32Secret(20);
    await db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').bind(secret, user.id).run();
    const label = encodeURIComponent(`Institute360:${user.email}`);
    const otpauth_uri = `otpauth://totp/${label}?secret=${secret}&issuer=Institute360&digits=6&period=30`;
    return jsonRes({ ok: true, secret, otpauth_uri });
  }
  if (path === '/api/auth/2fa/verify-enable' && method === 'POST') {
    const b = await request.json();
    const fullUser = await db.prepare('SELECT totp_secret FROM users WHERE id = ?').bind(user.id).first();
    if (!fullUser?.totp_secret) return jsonRes({ error: 'Start 2FA setup first.' }, 400);
    const ok = await verifyTotp(fullUser.totp_secret, b.code);
    if (!ok) return jsonRes({ error: 'Invalid 6-digit code. Check your Authenticator app and try again.' }, 400);
    const recoveryCodes = generateRecoveryCodes(6);
    const hashedCodes = [];
    for (const rc of recoveryCodes) hashedCodes.push(await sha256Hex('i360_rec::' + rc.replace(/[^A-Z0-9]/g, '')));
    await db.prepare('UPDATE users SET totp_enabled = 1, totp_backup_codes = ? WHERE id = ?').bind(JSON.stringify(hashedCodes), user.id).run();
    await logAudit(db, user.email, user.role, '2FA_ENABLED', 'TOTP Enabled with 6 recovery codes', request);
    return jsonRes({ ok: true, totp_enabled: 1, recovery_codes: recoveryCodes });
  }
  if (path === '/api/auth/2fa/disable' && method === 'POST') {
    const b = await request.json();
    const fullUser = await db.prepare('SELECT password_hash, totp_secret FROM users WHERE id = ?').bind(user.id).first();
    const passOk = await verifyPassword(b.password, fullUser?.password_hash);
    if (!passOk) return jsonRes({ error: 'Current password is incorrect.' }, 400);
    if (fullUser?.totp_secret) {
      const ok = await verifyTotp(fullUser.totp_secret, b.code);
      if (!ok) return jsonRes({ error: 'Invalid 6-digit 2FA code.' }, 400);
    }
    await db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = "", totp_backup_codes = "" WHERE id = ?').bind(user.id).run();
    await logAudit(db, user.email, user.role, '2FA_DISABLED', 'TOTP Disabled', request);
    return jsonRes({ ok: true, totp_enabled: 0 });
  }

  // =========================================================================
  // UNIFIED SECURE PAYMENT APIs (+1.5% CEILING ROUND-UP, 5 STATUSES, AUDIT)
  // =========================================================================
  if (path === '/api/payments/create' && method === 'POST') {
    const b = await request.json();
    const category = b.payment_category === 'student_fee' ? 'student_fee' : 'subscription';
    let baseAmt = 0;
    let planId = null;
    let plan = null;
    let noteStr = String(b.note || '').trim();
    const cycle = b.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    if (category === 'subscription') {
      plan = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(Number(b.plan_id || 1)).first();
      if (!plan) return jsonRes({ error: 'Selected plan not found.' }, 404);
      planId = plan.id;
      baseAmt = cycle === 'yearly' ? Number(plan.price_yearly) : Number(plan.price_monthly);
    } else {
      baseAmt = Number(b.base_amount || b.amount || 0);
      if (baseAmt <= 0) return jsonRes({ error: 'Valid base amount is required.' }, 400);
    }
    if (b.promo_code && String(b.promo_code).trim()) {
      const pr = await validatePromoCode(db, b.promo_code, baseAmt, plan?.code || 'starter');
      if (!pr.ok) return jsonRes({ error: pr.error }, 400);
      baseAmt = pr.final_base;
      noteStr = `[PROMO:${pr.code} -৳${pr.discount_amount}] ` + noteStr;
      await db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ?').bind(pr.promo.id).run();
    }
    const pct = await getOnlineChargePct(db);
    const calc = calcOnlinePayment(baseAmt, pct);
    const pRef = `PAY-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    const res = await db.prepare(`INSERT INTO payments (payment_ref, institute_id, user_id, student_id, payment_category, plan_id, billing_cycle, base_amount, charge_percent, charge_amount, total_amount, method, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
      .bind(pRef, user.institute_id || Number(b.institute_id) || null, user.id, b.student_id ? Number(b.student_id) : null, category, planId, cycle, calc.base_amount, calc.charge_percent, calc.charge_amount, calc.total_amount, String(b.method || 'bKash'), noteStr).run();
    let gateway_url = null;
    if (env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASS) {
      const apiBase = env.SSLCOMMERZ_SANDBOX === '1' ? 'https://sandbox.sslcommerz.com' : 'https://securepay.sslcommerz.com';
      const form = new URLSearchParams({
        store_id: env.SSLCOMMERZ_STORE_ID,
        store_passwd: env.SSLCOMMERZ_STORE_PASS,
        total_amount: String(calc.total_amount),
        currency: 'BDT',
        tran_id: pRef,
        success_url: `${url.origin}/?payment_status=success&ref=${encodeURIComponent(pRef)}`,
        fail_url: `${url.origin}/?payment_status=failed&ref=${encodeURIComponent(pRef)}`,
        cancel_url: `${url.origin}/?payment_status=cancelled&ref=${encodeURIComponent(pRef)}`,
        ipn_url: `${url.origin}/api/payments/webhook`,
        product_name: category === 'subscription' ? 'Institute360 Subscription' : 'Student Fee Payment',
        product_category: 'Education',
        product_profile: 'non-physical-goods',
        cus_name: user.name || 'Customer',
        cus_email: user.email || 'billing@institute360.com',
        cus_phone: user.phone || ((await db.prepare("SELECT value FROM settings WHERE key = 'support_whatsapp'").first())?.value || '01700000000'),
        cus_add1: 'Bangladesh',
        cus_city: 'Chattogram',
        cus_country: 'Bangladesh',
        shipping_method: 'NO'
      });
      try {
        const gwRes = await fetch(`${apiBase}/gwprocess/v4/api.php`, { method: 'POST', body: form });
        const gwJson = await gwRes.json();
        if (gwJson?.GatewayPageURL) gateway_url = gwJson.GatewayPageURL;
      } catch (_) {}
    }
    return jsonRes({ ok: true, id: res.meta.last_row_id, payment_ref: pRef, status: 'pending', gateway_url, ...calc }, 201);
  }

  if (path === '/api/payments/manual-submit' && method === 'POST') {
    const b = await request.json();
    const trx = String(b.trx_id || '').trim();
    if (!trx) return jsonRes({ error: 'Transaction ID is required.' }, 400);
    if (await isDuplicateTrxId(db, trx)) return jsonRes({ error: 'This Transaction ID has already been submitted. Duplicate TrxID is not allowed.' }, 409);
    const category = b.payment_category === 'student_fee' ? 'student_fee' : 'subscription';
    let baseAmt = 0;
    let planId = null;
    const cycle = b.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    if (category === 'subscription') {
      const plan = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(Number(b.plan_id || 1)).first();
      if (!plan) return jsonRes({ error: 'Selected plan not found.' }, 404);
      planId = plan.id;
      baseAmt = cycle === 'yearly' ? Number(plan.price_yearly) : Number(plan.price_monthly);
    } else {
      baseAmt = Number(b.base_amount || b.amount || 0);
      if (baseAmt <= 0) return jsonRes({ error: 'Valid base amount is required.' }, 400);
    }
    const pct = await getOnlineChargePct(db);
    const calc = calcOnlinePayment(baseAmt, pct);
    const pRef = `PAY-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    const res = await db.prepare(`INSERT INTO payments (payment_ref, institute_id, user_id, student_id, payment_category, plan_id, billing_cycle, base_amount, charge_percent, charge_amount, total_amount, method, trx_id, sender_phone, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'under_review', ?)`)
      .bind(pRef, user.institute_id || Number(b.institute_id) || null, user.id, b.student_id ? Number(b.student_id) : null, category, planId, cycle, calc.base_amount, calc.charge_percent, calc.charge_amount, calc.total_amount, String(b.method || 'bKash'), trx, String(b.sender_phone || ''), String(b.note || '')).run();
    if (category === 'subscription' && user.institute_id) {
      await db.prepare(`INSERT INTO subscription_payments (institute_id, plan_id, billing_cycle, amount, method, trx_id, sender_phone, note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`)
        .bind(user.institute_id, planId || 1, cycle, calc.total_amount, String(b.method || 'bKash'), trx, String(b.sender_phone || ''), `Base ৳${calc.base_amount} + ${calc.charge_percent}% = ৳${calc.total_amount} | Ref: ${pRef}`).run();
    }
    await logAudit(db, user.email, user.role, 'PAYMENT_MANUAL_SUBMIT', `${pRef} | TrxID: ${trx} | Total ৳${calc.total_amount}`, request);
    return jsonRes({ ok: true, id: res.meta.last_row_id, payment_ref: pRef, status: 'under_review', ...calc }, 201);
  }

  if (path === '/api/payments/verify' && method === 'POST') {
    const b = await request.json();
    const ref = String(b.payment_ref || '').trim();
    const trx = String(b.trx_id || '').trim();
    const pmt = ref ? await db.prepare('SELECT * FROM payments WHERE payment_ref = ?').bind(ref).first()
                    : (b.id ? await db.prepare('SELECT * FROM payments WHERE id = ?').bind(Number(b.id)).first() : null);
    if (!pmt) return jsonRes({ error: 'Payment not found.' }, 404);
    if (user.role !== 'superadmin' && Number(pmt.institute_id) !== Number(user.institute_id)) return jsonRes({ error: 'Forbidden' }, 403);
    if (pmt.status === 'paid') return jsonRes({ ok: true, already_paid: true, payment: pmt });
    const gwSecret = String(env.PAYMENT_GATEWAY_SECRET || '').trim();
    const providedGwTok = String(request.headers.get('X-Gateway-Token') || b.gateway_token || '').trim();
    if (!gwSecret || !timingSafeEqualStr(providedGwTok, gwSecret)) {
      return jsonRes({ error: 'Backend gateway verification failed. Use manual submission for Admin review.' }, 403);
    }
    if (trx && (!pmt.trx_id || pmt.trx_id.toLowerCase() !== trx.toLowerCase())) {
      if (await isDuplicateTrxId(db, trx)) return jsonRes({ error: 'Duplicate Transaction ID rejected.' }, 409);
    }
    await db.prepare('UPDATE payments SET status = "paid", trx_id = COALESCE(NULLIF(?, ""), trx_id), reviewed_by = "gateway_verify", reviewed_at = ? WHERE id = ?')
      .bind(trx, todayISO(), pmt.id).run();
    const updated = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(pmt.id).first();
    await applyPaymentSideEffectsOnce(db, updated);
    await logAudit(db, user.email, user.role, 'PAYMENT_VERIFIED', `${pmt.payment_ref} | ৳${pmt.total_amount}`, request);
    return jsonRes({ ok: true, status: 'paid', payment: updated });
  }

  if (path === '/api/payments/history' && method === 'GET') {
    const rawQ = String(url.searchParams.get('trx_id') || url.searchParams.get('q') || '').trim();
    const fStatus = String(url.searchParams.get('status') || '').trim().toLowerCase();
    const fCat = String(url.searchParams.get('category') || '').trim().toLowerCase();
    const fInstId = Number(url.searchParams.get('institute_id') || 0) || 0;
    const fStuId = Number(url.searchParams.get('student_id') || 0) || 0;
    const likeQ = rawQ ? `%${rawQ.toLowerCase()}%` : '';
    const numQ = /^\d+$/.test(rawQ) ? Number(rawQ) : 0;
    let rows = [];
    let legacyPayments = [];
    let matchedFees = [];
    if (user.role === 'superadmin') {
      const conds = [];
      const binds = [];
      if (fInstId > 0) { conds.push('p.institute_id = ?'); binds.push(fInstId); }
      if (fStuId > 0) { conds.push('p.student_id = ?'); binds.push(fStuId); }
      if (fCat) { conds.push('lower(p.payment_category) = ?'); binds.push(fCat); }
      if (fStatus) { conds.push('lower(p.status) = ?'); binds.push(fStatus); }
      if (likeQ) {
        if (numQ > 0) {
          conds.push('(p.id = ? OR p.institute_id = ? OR p.student_id = ? OR lower(COALESCE(p.trx_id, "")) LIKE ? OR lower(COALESCE(p.payment_ref, "")) LIKE ? OR lower(COALESCE(p.sender_phone, "")) LIKE ? OR lower(COALESCE(i.name_en, "")) LIKE ? OR lower(COALESCE(i.code, "")) LIKE ? OR lower(COALESCE(s.name, "")) LIKE ?)');
          binds.push(numQ, numQ, numQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ);
        } else {
          conds.push('(lower(COALESCE(p.trx_id, "")) LIKE ? OR lower(COALESCE(p.payment_ref, "")) LIKE ? OR lower(COALESCE(p.sender_phone, "")) LIKE ? OR lower(COALESCE(i.name_en, "")) LIKE ? OR lower(COALESCE(i.code, "")) LIKE ? OR lower(COALESCE(s.name, "")) LIKE ?)');
          binds.push(likeQ, likeQ, likeQ, likeQ, likeQ, likeQ);
        }
      }
      const whereSql = conds.length ? ('WHERE ' + conds.join(' AND ')) : '';
      const stmt = db.prepare(`SELECT p.*, i.name_en as institute_name, i.code as institute_code, s.name as student_name, s.roll_no as student_roll, s.class_name as student_class FROM payments p LEFT JOIN institutes i ON p.institute_id = i.id LEFT JOIN students s ON p.student_id = s.id ${whereSql} ORDER BY p.id DESC LIMIT 300`);
      rows = (binds.length ? await stmt.bind(...binds).all() : await stmt.all()).results;
      if (likeQ || fInstId > 0) {
        const lConds = [];
        const lBinds = [];
        if (fInstId > 0) { lConds.push('sp.institute_id = ?'); lBinds.push(fInstId); }
        if (likeQ) {
          if (numQ > 0) {
            lConds.push('(sp.id = ? OR sp.institute_id = ? OR lower(COALESCE(sp.trx_id, "")) LIKE ? OR lower(COALESCE(sp.sender_phone, "")) LIKE ? OR lower(COALESCE(i.name_en, "")) LIKE ? OR lower(COALESCE(i.code, "")) LIKE ?)');
            lBinds.push(numQ, numQ, likeQ, likeQ, likeQ, likeQ);
          } else {
            lConds.push('(lower(COALESCE(sp.trx_id, "")) LIKE ? OR lower(COALESCE(sp.sender_phone, "")) LIKE ? OR lower(COALESCE(i.name_en, "")) LIKE ? OR lower(COALESCE(i.code, "")) LIKE ?)');
            lBinds.push(likeQ, likeQ, likeQ, likeQ);
          }
        }
        const lWhere = lConds.length ? ('WHERE ' + lConds.join(' AND ')) : '';
        const lStmt = db.prepare(`SELECT sp.*, i.name_en as institute_name, i.code as institute_code, pl.name_en as plan_name FROM subscription_payments sp LEFT JOIN institutes i ON sp.institute_id = i.id LEFT JOIN plans pl ON sp.plan_id = pl.id ${lWhere} ORDER BY sp.id DESC LIMIT 100`);
        legacyPayments = (lBinds.length ? await lStmt.bind(...lBinds).all() : await lStmt.all()).results;
      }
      if (fStuId > 0) {
        matchedFees = (await db.prepare(`SELECT f.*, i.name_en as institute_name, i.code as institute_code, s.name as student_name, s.class_name as student_class, s.roll_no as student_roll FROM fees f LEFT JOIN institutes i ON f.institute_id = i.id LEFT JOIN students s ON f.student_id = s.id WHERE f.student_id = ? ORDER BY f.id DESC LIMIT 100`).bind(fStuId).all()).results;
      }
    } else {
      const conds = ['p.institute_id = ?'];
      const binds = [user.institute_id];
      if (fStuId > 0) { conds.push('p.student_id = ?'); binds.push(fStuId); }
      if (fCat) { conds.push('lower(p.payment_category) = ?'); binds.push(fCat); }
      if (fStatus) { conds.push('lower(p.status) = ?'); binds.push(fStatus); }
      if (likeQ) {
        if (numQ > 0) {
          conds.push('(p.id = ? OR p.student_id = ? OR lower(COALESCE(p.trx_id, "")) LIKE ? OR lower(COALESCE(p.payment_ref, "")) LIKE ? OR lower(COALESCE(p.sender_phone, "")) LIKE ? OR lower(COALESCE(s.name, "")) LIKE ? OR lower(COALESCE(s.roll_no, "")) LIKE ?)');
          binds.push(numQ, numQ, likeQ, likeQ, likeQ, likeQ, likeQ);
        } else {
          conds.push('(lower(COALESCE(p.trx_id, "")) LIKE ? OR lower(COALESCE(p.payment_ref, "")) LIKE ? OR lower(COALESCE(p.sender_phone, "")) LIKE ? OR lower(COALESCE(s.name, "")) LIKE ? OR lower(COALESCE(s.roll_no, "")) LIKE ?)');
          binds.push(likeQ, likeQ, likeQ, likeQ, likeQ);
        }
      }
      rows = (await db.prepare(`SELECT p.*, s.name as student_name, s.roll_no as student_roll, s.class_name as student_class FROM payments p LEFT JOIN students s ON p.student_id = s.id WHERE ${conds.join(' AND ')} ORDER BY p.id DESC LIMIT 300`).bind(...binds).all()).results;
      if (likeQ || fStuId > 0) {
        const fConds = ['f.institute_id = ?'];
        const fBinds = [user.institute_id];
        if (fStuId > 0) { fConds.push('f.student_id = ?'); fBinds.push(fStuId); }
        if (likeQ) {
          if (numQ > 0) {
            fConds.push('(f.id = ? OR f.student_id = ? OR lower(COALESCE(f.note, "")) LIKE ? OR lower(COALESCE(f.receipt_no, "")) LIKE ? OR lower(COALESCE(s.name, "")) LIKE ? OR lower(COALESCE(s.roll_no, "")) LIKE ?)');
            fBinds.push(numQ, numQ, likeQ, likeQ, likeQ, likeQ);
          } else {
            fConds.push('(lower(COALESCE(f.note, "")) LIKE ? OR lower(COALESCE(f.receipt_no, "")) LIKE ? OR lower(COALESCE(s.name, "")) LIKE ? OR lower(COALESCE(s.roll_no, "")) LIKE ?)');
            fBinds.push(likeQ, likeQ, likeQ, likeQ);
          }
        }
        matchedFees = (await db.prepare(`SELECT f.*, s.name as student_name, s.class_name as student_class, s.roll_no as student_roll FROM fees f LEFT JOIN students s ON f.student_id = s.id WHERE ${fConds.join(' AND ')} ORDER BY f.id DESC LIMIT 100`).bind(...fBinds).all()).results;
      }
    }
    const paidRows = rows.filter(r => r.status === 'paid');
    const summary = {
      total_base: paidRows.reduce((a, r) => a + Number(r.base_amount || 0), 0),
      total_charge: paidRows.reduce((a, r) => a + Number(r.charge_amount || 0), 0),
      total_with_charge: paidRows.reduce((a, r) => a + Number(r.total_amount || 0), 0)
    };
    return jsonRes({ payments: rows, legacyPayments, matchedFees, query: rawQ, institute_id: fInstId || null, student_id: fStuId || null, summary });
  }

  const singlePmtMatch = path.match(/^\/api\/payments\/(\d+)$/);
  if (singlePmtMatch && method === 'GET') {
    const pid = Number(singlePmtMatch[1]);
    const pmt = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(pid).first();
    if (!pmt) return jsonRes({ error: 'Payment not found.' }, 404);
    if (user.role !== 'superadmin' && Number(pmt.institute_id) !== Number(user.institute_id)) return jsonRes({ error: 'Forbidden' }, 403);
    return jsonRes({ payment: pmt });
  }

  const adminPmtMatch = path.match(/^\/api\/admin\/payments\/(\d+)\/(approve|reject|refund)$/);
  if (adminPmtMatch && method === 'POST') {
    if (user.role !== 'superadmin' && user.role !== 'admin') return jsonRes({ error: 'Admin access required.' }, 403);
    if (user.role === 'superadmin' && !['owner', 'billing'].includes(String(user.sa_role || 'owner').toLowerCase())) {
      await logAudit(db, user.email, `superadmin:${user.sa_role || 'unknown'}`, 'SA_RBAC_BLOCKED', `POST ${path}`, request);
      try { await sendOwnerAlert(db, 'Security Alert: Blocked Payment Action', `${user.email} (${user.sa_role}) attempted ${path}`); } catch {}
      return jsonRes({ error: 'Only Platform Owner or Billing role can approve, reject, or refund payments.' }, 403);
    }
    const pid = Number(adminPmtMatch[1]);
    const act = adminPmtMatch[2];
    const pmt = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(pid).first();
    if (!pmt) return jsonRes({ error: 'Payment not found.' }, 404);
    if (user.role !== 'superadmin' && Number(pmt.institute_id) !== Number(user.institute_id)) return jsonRes({ error: 'Forbidden' }, 403);
    if (user.role !== 'superadmin' && pmt.payment_category === 'subscription') return jsonRes({ error: 'Only Super Admin can approve/refund subscription payments.' }, 403);

    const statusMap = { approve: 'paid', reject: 'failed', refund: 'refunded' };
    const nextStatus = statusMap[act];
    await db.prepare('UPDATE payments SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
      .bind(nextStatus, user.email, todayISO(), pid).run();
    let extended = false;
    if (act === 'approve') {
      const updated = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(pid).first();
      extended = await applyPaymentSideEffectsOnce(db, updated);
    }
    await logAudit(db, user.email, user.role, `ADMIN_PAYMENT_${act.toUpperCase()}`, `${pmt.payment_ref} | Status -> ${nextStatus} | Total ৳${pmt.total_amount} | SubExtended=${extended}`, request);
    return jsonRes({ ok: true, id: pid, status: nextStatus, subscription_extended: extended });
  }

  if (path === '/api/auth/change-password' && method === 'POST') {
    const b = await request.json();
    if (!b.new_password || String(b.new_password).length < 8) {
      return jsonRes({ error: 'New password must be at least 8 characters.' }, 400);
    }
    const fullUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    const ok = await verifyPassword(b.current_password, fullUser.password_hash);
    if (!ok) return jsonRes({ error: 'Current password is incorrect.' }, 400);
    const nextHash = await hashPassword(b.new_password);
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(nextHash, user.id).run();
    await logAudit(db, user.email, user.role, 'PASSWORD_CHANGED', 'Self', request);
    return jsonRes({ ok: true });
  }

  // --- SUPER ADMIN ROUTES (FULL MASTER CONTROL) ---
  if (path.startsWith('/api/superadmin/')) {
    if (user.role !== 'superadmin') return jsonRes({ error: 'Super Admin access required' }, 403);
    const saRole = String(user.sa_role || 'owner').toLowerCase();
    const SA_ROLE_ALLOW = {
      support: ['/api/superadmin/dashboard', '/api/superadmin/tickets/reply', '/api/superadmin/auto-diagnose', '/api/superadmin/auto-solve', '/api/superadmin/integrity-check', '/api/superadmin/integrity-clean', '/api/superadmin/system-health', '/api/superadmin/error-logs/clear'],
      billing: ['/api/superadmin/dashboard', '/api/superadmin/payment-action', '/api/superadmin/payments/clear-legacy', '/api/superadmin/reconciliation', '/api/superadmin/partner-payouts', '/api/superadmin/partners', '/api/superadmin/partners/payout', '/api/superadmin/promo-codes', '/api/superadmin/promo-codes/action', '/api/superadmin/institute-addons/grant', '/api/superadmin/institute-addons/action'],
      sales: ['/api/superadmin/dashboard', '/api/superadmin/lead-action', '/api/superadmin/institute-action', '/api/superadmin/promo-codes', '/api/superadmin/partners']
    };
    if (saRole !== 'owner') {
      const allowedPaths = SA_ROLE_ALLOW[saRole] || ['/api/superadmin/dashboard'];
      if (!allowedPaths.includes(path)) {
        await logAudit(db, user.email, `superadmin:${saRole}`, 'SA_RBAC_BLOCKED', `${method} ${path}`, request);
        try { await sendOwnerAlert(db, 'Security Alert: Blocked Team Action', `${user.email} (${saRole}) attempted restricted action: ${method} ${path}`); } catch {}
        return jsonRes({ error: `Access denied for '${saRole}' role. Owner permission required.` }, 403);
      }
    }

    // --- v170: SUPER ADMIN TEAM & TIME-LIMITED SUPPORT ACCESS MANAGER ---
    if (path === '/api/superadmin/team' && method === 'POST') {
      if (saRole !== 'owner') return jsonRes({ error: 'Only Platform Owner can manage Super Admin team.' }, 403);
      const b = await request.json();
      const name = String(b.name || '').trim().slice(0, 100);
      const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
      const phone = String(b.phone || '').trim().slice(0, 30);
      const password = String(b.password || '').trim();
      const targetRole = ['owner', 'support', 'billing', 'sales'].includes(String(b.sa_role || '').toLowerCase())
        ? String(b.sa_role).toLowerCase() : 'support';
      const expHours = Math.max(0, Math.min(8760, Number(b.expires_hours || 0)));
      if (name.length < 2) return jsonRes({ error: 'Member name is required.' }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonRes({ error: 'Valid email is required.' }, 400);
      if (password.length < 8) return jsonRes({ error: 'Password must be at least 8 characters for Super Admin team.' }, 400);
      const dup = await db.prepare('SELECT id FROM users WHERE lower(email) = ?').bind(email).first();
      if (dup) return jsonRes({ error: 'Email is already registered.' }, 409);
      const ph = await hashPassword(password);
      const accessExpiresAt = expHours > 0 ? new Date(Date.now() + expHours * 3600 * 1000).toISOString() : '';
      const ins = await db.prepare("INSERT INTO users (institute_id, role, sa_role, access_expires_at, name, email, phone, password_hash, status, login_approved) VALUES (NULL, 'superadmin', ?, ?, ?, ?, ?, ?, 'active', 1)")
        .bind(targetRole, accessExpiresAt, name, email, phone, ph).run();
      await logAudit(db, user.email, 'superadmin:owner', 'SA_TEAM_CREATED', `Added ${email} as ${targetRole}${accessExpiresAt ? ' (expires ' + accessExpiresAt + ')' : ' (permanent)'}`, request);
      try { await sendOwnerAlert(db, 'Super Admin Team Added', `${user.email} added ${name} (${email}) as ${targetRole.toUpperCase()}${expHours ? ` for ${expHours}h` : ' (Permanent)'}.`); } catch {}
      return jsonRes({ ok: true, member_id: ins.meta?.last_row_id, sa_role: targetRole, access_expires_at: accessExpiresAt });
    }

    if (path === '/api/superadmin/team/action' && method === 'POST') {
      if (saRole !== 'owner') return jsonRes({ error: 'Only Platform Owner can modify team members.' }, 403);
      const b = await request.json();
      const targetId = Number(b.user_id || 0);
      const action = String(b.action || '');
      if (!targetId) return jsonRes({ error: 'User ID required.' }, 400);
      if (targetId === Number(user.id) && ['suspend', 'delete'].includes(action)) {
        return jsonRes({ error: 'You cannot suspend or delete your own active Owner account.' }, 400);
      }
      const target = await db.prepare("SELECT id, email, name, sa_role, status FROM users WHERE id = ? AND role = 'superadmin'").bind(targetId).first();
      if (!target) return jsonRes({ error: 'Team member not found.' }, 404);
      if (action === 'suspend') {
        await db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").bind(targetId).run();
      } else if (action === 'activate') {
        await db.prepare("UPDATE users SET status = 'active' WHERE id = ?").bind(targetId).run();
      } else if (action === 'extend_24h') {
        const nextExp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
        await db.prepare("UPDATE users SET status = 'active', access_expires_at = ? WHERE id = ?").bind(nextExp, targetId).run();
      } else if (action === 'delete') {
        await db.prepare("DELETE FROM users WHERE id = ? AND role = 'superadmin'").bind(targetId).run();
      } else {
        return jsonRes({ error: 'Invalid action.' }, 400);
      }
      await logAudit(db, user.email, 'superadmin:owner', 'SA_TEAM_ACTION', `${action.toUpperCase()} on ${target.email} (${target.sa_role || 'owner'})`, request);
      try { await sendOwnerAlert(db, 'Super Admin Team Updated', `${user.email} executed ${action.toUpperCase()} on ${target.email}.`); } catch {}
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/seed-demo' && method === 'POST') {
      if (env.DEMO_LOGIN_ENABLED !== 'true') return jsonRes({ error: 'Demo data seeding is disabled. Enable DEMO_LOGIN_ENABLED only for a dedicated demo environment.' }, 403);
      const summary = await seedRichDemoData(db);
      await logAudit(db, user.email, user.role, 'RESET_LIVE_DEMO_DATA', JSON.stringify(summary), request);
      return jsonRes({ ok: true, summary });
    }

    if (path === '/api/superadmin/dashboard' && method === 'GET') {
      const institutes = (await db.prepare(`SELECT i.*, p.name_en as plan_name_en, p.name_bn as plan_name_bn,
        (SELECT COUNT(*) FROM students s WHERE s.institute_id = i.id) as student_count,
        (SELECT COUNT(*) FROM teachers t WHERE t.institute_id = i.id) as teacher_count,
        (SELECT COUNT(*) FROM users u WHERE u.institute_id = i.id AND u.role = 'admin' AND COALESCE(u.login_approved, 1) = 0) as pending_login_count
        FROM institutes i LEFT JOIN plans p ON i.plan_id = p.id ORDER BY i.id DESC`).all()).results;
      const payments = (await db.prepare(`SELECT sp.*, i.name_en as institute_name, i.code as institute_code, p.name_en as plan_name
        FROM subscription_payments sp LEFT JOIN institutes i ON sp.institute_id = i.id LEFT JOIN plans p ON sp.plan_id = p.id ORDER BY sp.id DESC`).all()).results;
      const plans = (await db.prepare('SELECT * FROM plans ORDER BY sort_order ASC').all()).results;
      const settingsRows = (await db.prepare('SELECT key, value FROM settings').all()).results;
      const settings = Object.fromEntries(settingsRows.map(r => [r.key, r.value]));
      const leads = (await db.prepare('SELECT * FROM lead_inquiries ORDER BY id DESC LIMIT 200').all()).results;
      const auditLogs = (await db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all()).results;
      const autoBackups = (await db.prepare('SELECT id, backup_date, summary_text, created_at FROM auto_backups ORDER BY id DESC LIMIT 14').all()).results;
      const unifiedPayments = (await db.prepare('SELECT p.*, i.name_en as institute_name, i.code as institute_code, s.name as student_name, s.roll_no as student_roll, s.class_name as student_class FROM payments p LEFT JOIN institutes i ON p.institute_id = i.id LEFT JOIN students s ON p.student_id = s.id ORDER BY p.id DESC LIMIT 200').all()).results;
      const rawPromos = (await db.prepare('SELECT * FROM promo_codes ORDER BY id DESC LIMIT 100').all()).results || [];
      const partnerPayouts = (await db.prepare('SELECT * FROM partner_payouts ORDER BY id DESC LIMIT 100').all()).results || [];
      const promoCodes = rawPromos.map(pc => {
        const tag = `[PROMO:${String(pc.code || '').toUpperCase()} `;
        const matched = unifiedPayments.filter(up => String(up.note || '').toUpperCase().includes(tag));
        const approvedSales = matched.filter(up => ['approved', 'paid'].includes(String(up.status || '').toLowerCase())).reduce((s, x) => s + Number(x.base_amount || x.total_amount || 0), 0);
        const pendingSales = matched.filter(up => ['pending', 'under_review'].includes(String(up.status || '').toLowerCase())).reduce((s, x) => s + Number(x.base_amount || x.total_amount || 0), 0);
        const commPct = Math.min(50, Math.max(0, Number(pc.commission_percent || 0)));
        const earnedCommission = Math.round((approvedSales * commPct) / 100);
        const paidCommission = partnerPayouts.filter(pp => Number(pp.promo_id) === Number(pc.id)).reduce((s, x) => s + Number(x.amount || 0), 0);
        const dueCommission = Math.max(0, earnedCommission - paidCommission);
        return { ...pc, sales_count: matched.length, approved_sales: approvedSales, pending_sales: pendingSales, earned_commission: earnedCommission, paid_commission: paidCommission, due_commission: dueCommission };
      });
      const addonCatalog = (await db.prepare('SELECT * FROM addon_catalog ORDER BY sort_order ASC, id ASC').all()).results || [];
      const instituteAddons = (await db.prepare(`SELECT ia.*, i.name_en as institute_name, i.code as institute_code, i.phone as institute_phone, i.email as institute_email, ac.name_en as addon_name_en, ac.name_bn as addon_name_bn, ac.billing_type, ac.price_bdt as catalog_price FROM institute_addons ia LEFT JOIN institutes i ON ia.institute_id = i.id LEFT JOIN addon_catalog ac ON ia.addon_id = ac.id ORDER BY ia.id DESC LIMIT 200`).all()).results || [];
      const supportTickets = (await db.prepare('SELECT * FROM support_tickets ORDER BY CASE status WHEN "open" THEN 0 WHEN "in_progress" THEN 1 ELSE 2 END, id DESC LIMIT 200').all()).results || [];
      const errorLogs = (await db.prepare('SELECT * FROM error_logs ORDER BY id DESC LIMIT 60').all()).results || [];
      const errors24h = (await db.prepare("SELECT COUNT(*) as c FROM error_logs WHERE created_at >= datetime('now', '-1 day')").first())?.c || 0;
      const saTeam = saRole === 'owner'
        ? ((await db.prepare("SELECT id, name, email, phone, COALESCE(sa_role, 'owner') as sa_role, status, COALESCE(access_expires_at, '') as access_expires_at, last_login_at, last_login_ip, login_count, created_at FROM users WHERE role = 'superadmin' ORDER BY id ASC").all()).results || [])
        : [];
      const safeSettings = saRole === 'owner' ? settings : { brand_name: settings.brand_name || 'Institute360', support_whatsapp: settings.support_whatsapp || '' };
      const safeBackups = saRole === 'owner' ? autoBackups : [];
      let partners = [];
      let partnerCommissions = [];
      try {
        partners = (await db.prepare(`SELECT p.*,
          (SELECT COUNT(*) FROM institutes i WHERE upper(COALESCE(i.referred_by,'')) = upper(p.code)) as institutes_count,
          (SELECT COUNT(*) FROM institutes i WHERE upper(COALESCE(i.referred_by,'')) = upper(p.code) AND i.status IN ('active','trial')) as active_institutes,
          (SELECT COALESCE(SUM(pc.commission_amount), 0) FROM partner_commissions pc WHERE pc.partner_id = p.id) as total_earned,
          (SELECT COALESCE(SUM(pc.commission_amount), 0) FROM partner_commissions pc WHERE pc.partner_id = p.id AND pc.status = 'unpaid') as unpaid_amount,
          (SELECT COALESCE(SUM(pc.commission_amount), 0) FROM partner_commissions pc WHERE pc.partner_id = p.id AND pc.status = 'paid') as paid_amount
          FROM partners p ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, p.id DESC`).all()).results || [];
        partnerCommissions = (await db.prepare(`SELECT pc.*, p.name as partner_name, p.code as partner_code, i.name_en as institute_name, i.code as institute_code
          FROM partner_commissions pc
          LEFT JOIN partners p ON pc.partner_id = p.id
          LEFT JOIN institutes i ON pc.institute_id = i.id
          ORDER BY pc.id DESC LIMIT 120`).all()).results || [];
      } catch {}
      return jsonRes({ institutes, payments, unifiedPayments, plans, settings: safeSettings, leads, auditLogs, autoBackups: safeBackups, promoCodes, partnerPayouts, partners, partnerCommissions, addonCatalog, instituteAddons, supportTickets, errorLogs, errors24h, saTeam, mySaRole: saRole });
    }

    if (path === '/api/superadmin/partners' && method === 'POST') {
      const b = await request.json();
      const action = String(b.action || 'create');
      if (action === 'create') {
        const name = String(b.name || '').trim().slice(0, 120);
        const phone = String(b.phone || '').trim().slice(0, 30);
        const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
        const district = String(b.district || '').trim().slice(0, 80);
        const organization = String(b.organization || '').trim().slice(0, 140);
        const nidNumber = String(b.nid_number || '').trim().slice(0, 40);
        const payoutMethod = ['bKash', 'Nagad', 'Rocket', 'Bank'].includes(String(b.payout_method || '')) ? String(b.payout_method) : 'bKash';
        const payoutAccount = String(b.payout_account || phone).trim().slice(0, 140);
        const tier = String(b.tier || 'reseller') === 'referral' ? 'referral' : 'reseller';
        const rate = Math.min(50, Math.max(1, Number(b.commission_rate || (tier === 'referral' ? 20 : 30))));
        if (name.length < 2 || phone.length < 10) return jsonRes({ error: 'Partner name and valid phone are required.' }, 400);
        const rawCode = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
        const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 5) || 'PTR';
        let code = rawCode || `PTR-${slug}${Math.floor(10 + Math.random() * 90)}`;
        const dup = await db.prepare('SELECT id FROM partners WHERE upper(code) = ?').bind(code).first();
        if (dup) return jsonRes({ error: `Partner code ${code} already exists.` }, 409);
        const ins = await db.prepare(`INSERT INTO partners (code, name, phone, email, district, organization, nid_number, payout_method, payout_account, commission_rate, tier, agreement_version, agreement_accepted, agreement_accepted_at, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1.0', 1, ?, 'active', ?)`)
          .bind(code, name, phone, email, district, organization, nidNumber, payoutMethod, payoutAccount, rate, tier, new Date().toISOString(), String(b.notes || 'Added by Super Admin').slice(0, 300)).run();
        await logAudit(db, user.email, user.role, 'PARTNER_CREATED', `${code} (${name}, ${rate}%)`, request);
        return jsonRes({ ok: true, id: ins.meta?.last_row_id, code });
      }
      const pid = Number(b.partner_id || 0);
      if (!pid) return jsonRes({ error: 'Partner ID required.' }, 400);
      if (action === 'approve' && !['owner', 'billing'].includes(saRole)) {
        await logAudit(db, user.email, `superadmin:${saRole}`, 'SA_RBAC_BLOCKED', `Partner approve #${pid}`, request);
        return jsonRes({ error: 'Only Owner or Billing can approve partners.' }, 403);
      }
      if ((action === 'suspend' || action === 'update_rate') && saRole !== 'owner') {
        await logAudit(db, user.email, `superadmin:${saRole}`, 'SA_RBAC_BLOCKED', `Partner ${action} #${pid}`, request);
        return jsonRes({ error: 'Only Platform Owner can suspend partners or modify commission rates.' }, 403);
      }
      if (action === 'approve') {
        await db.prepare("UPDATE partners SET status = 'active' WHERE id = ?").bind(pid).run();
        await logAudit(db, user.email, user.role, 'PARTNER_APPROVED', `Partner #${pid}`, request);
        return jsonRes({ ok: true });
      }
      if (action === 'suspend') {
        await db.prepare("UPDATE partners SET status = 'suspended' WHERE id = ?").bind(pid).run();
        await logAudit(db, user.email, user.role, 'PARTNER_SUSPENDED', `Partner #${pid}`, request);
        return jsonRes({ ok: true });
      }
      if (action === 'update_rate') {
        const rate = Math.min(50, Math.max(0, Number(b.commission_rate || 30)));
        const tier = String(b.tier || 'reseller') === 'referral' ? 'referral' : 'reseller';
        await db.prepare('UPDATE partners SET commission_rate = ?, tier = ? WHERE id = ?').bind(rate, tier, pid).run();
        await logAudit(db, user.email, user.role, 'PARTNER_RATE_UPDATED', `Partner #${pid} -> ${tier} ${rate}%`, request);
        return jsonRes({ ok: true });
      }
      return jsonRes({ error: 'Invalid partner action.' }, 400);
    }

    if (path === '/api/superadmin/partners/payout' && method === 'POST') {
      const b = await request.json();
      const pid = Number(b.partner_id || 0);
      const payoutRef = String(b.payout_ref || '').trim().slice(0, 120);
      if (!pid) return jsonRes({ error: 'Partner ID required.' }, 400);
      if (!payoutRef) return jsonRes({ error: 'Payout reference / TrxID is required.' }, 400);
      const unpaid = await db.prepare("SELECT COUNT(*) as c, COALESCE(SUM(commission_amount), 0) as total FROM partner_commissions WHERE partner_id = ? AND status = 'unpaid'").bind(pid).first();
      if (!unpaid || Number(unpaid.c) === 0) return jsonRes({ error: 'No unpaid commissions found for this partner.' }, 400);
      await db.prepare("UPDATE partner_commissions SET status = 'paid', paid_at = ?, payout_ref = ? WHERE partner_id = ? AND status = 'unpaid'")
        .bind(todayISO(), payoutRef, pid).run();
      await logAudit(db, user.email, user.role, 'PARTNER_COMMISSION_PAID', `Partner #${pid} | BDT ${unpaid.total} | Ref: ${payoutRef}`, request);
      try { await sendOwnerAlert(db, 'Partner Commission Paid', `Partner #${pid} paid BDT ${unpaid.total} (${unpaid.c} invoices). Ref: ${payoutRef}`); } catch {}
      return jsonRes({ ok: true, paid_count: Number(unpaid.c), paid_amount: Number(unpaid.total) });
    }

    if (path === '/api/superadmin/institute-action' && method === 'POST') {
      const b = await request.json();
      const id = Number(b.institute_id);
      if (b.action === 'approve_login') {
        await db.prepare('UPDATE users SET login_approved = 1 WHERE institute_id = ?').bind(id).run();
        await logAudit(db, user.email, user.role, 'APPROVE_FIRST_LOGIN', `Institute #${id}`, request);
      } else if (b.action === 'reset_2fa') {
        await db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = "", totp_backup_codes = "" WHERE institute_id = ? AND role = "admin"').bind(id).run();
        await logAudit(db, user.email, user.role, 'INSTITUTE_ADMIN_2FA_RESET', `Institute #${id}`, request);
      } else if (b.action === 'status') {
        await db.prepare('UPDATE institutes SET status = ? WHERE id = ?').bind(String(b.status), id).run();
      } else if (b.action === 'extend') {
        const inst = await db.prepare('SELECT id, parent_institute_id, subscription_end FROM institutes WHERE id = ?').bind(id).first();
        const rootId = Number(inst?.parent_institute_id || id);
        const rootRow = (inst?.parent_institute_id) ? ((await db.prepare('SELECT subscription_end FROM institutes WHERE id = ?').bind(rootId).first()) || inst) : inst;
        const base = rootRow?.subscription_end && rootRow.subscription_end > todayISO() ? rootRow.subscription_end : todayISO();
        const nextEnd = addDaysISO(base, Number(b.days) || 30);
        await db.prepare("UPDATE institutes SET status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'active' END, subscription_end = ? WHERE id = ? OR parent_institute_id = ?").bind(nextEnd, rootId, rootId).run();
        return jsonRes({ ok: true, subscription_end: nextEnd });
      } else if (b.action === 'set_expiry') {
        const dt = String(b.subscription_end || '').trim();
        if (!dt) return jsonRes({ error: 'Valid expiry date required.' }, 400);
        const inst = await db.prepare('SELECT id, parent_institute_id FROM institutes WHERE id = ?').bind(id).first();
        const rootId = Number(inst?.parent_institute_id || id);
        await db.prepare('UPDATE institutes SET subscription_end = ? WHERE id = ? OR parent_institute_id = ?').bind(dt, rootId, rootId).run();
        return jsonRes({ ok: true, subscription_end: dt });
      } else if (b.action === 'toggle_integration') {
        await db.prepare('UPDATE institutes SET integration_enabled = CASE WHEN integration_enabled = 1 THEN 0 ELSE 1 END WHERE id = ?').bind(id).run();
      } else if (b.action === 'rotate_key') {
        await db.prepare('UPDATE institutes SET api_key = ? WHERE id = ?').bind(genApiKey(), id).run();
      } else if (b.action === 'delete') {
        const cascadeTables = [
          'marks', 'hifz_progress', 'fees', 'attendance', 'payroll', 'expenses', 'donations',
          'exams', 'notices', 'routines', 'online_admissions', 'homework', 'boarding_rooms',
          'staff_activity_logs', 'staff_leaves', 'library_books', 'transport_routes',
          'payments', 'subscription_payments', 'trash_bin', 'institute_addons', 'support_tickets', 'principal_history',
          'custom_form_submissions', 'custom_forms', 'students', 'teachers', 'users'
        ];
        for (const tbl of cascadeTables) {
          try { await db.prepare(`DELETE FROM ${tbl} WHERE institute_id = ?`).bind(id).run(); } catch {}
        }
        await db.prepare('DELETE FROM institutes WHERE id = ?').bind(id).run();
        await logAudit(db, user.email, user.role, 'INSTITUTE_DELETED_CASCADE', `Deleted Institute #${id} and all child records`, request);
      }
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/payment-action' && method === 'POST') {
      const b = await request.json();
      const payId = Number(b.payment_id);
      const pay = await db.prepare('SELECT * FROM subscription_payments WHERE id = ?').bind(payId).first();
      if (!pay) return jsonRes({ error: 'Payment not found' }, 404);
      if (pay.status === 'approved' && b.action === 'approve') return jsonRes({ error: 'Payment already approved. Cannot extend subscription twice.' }, 409);
      const newStatus = b.action === 'approve' ? 'approved' : (b.action === 'refund' ? 'refunded' : 'rejected');
      await db.prepare('UPDATE subscription_payments SET status = ?, reviewed_at = ? WHERE id = ?').bind(newStatus, todayISO(), payId).run();
      await db.prepare('UPDATE payments SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE lower(trx_id) = lower(?)').bind(newStatus === 'approved' ? 'paid' : (newStatus === 'refunded' ? 'refunded' : 'failed'), user.email, todayISO(), pay.trx_id || '').run();
      await logAudit(db, user.email, user.role, 'SA_PAYMENT_' + newStatus.toUpperCase(), `SubPay #${payId} | TrxID: ${pay.trx_id} | ৳${pay.amount}`, request);
      if (newStatus === 'approved') {
        const isProrated = String(pay.note || '').includes('[PRORATED');
        const days = pay.billing_cycle === 'yearly' ? 365 : 30;
        const rawInst = await db.prepare('SELECT id, parent_institute_id, subscription_end, referred_by FROM institutes WHERE id = ?').bind(pay.institute_id).first();
        const rootId = Number(rawInst?.parent_institute_id || pay.institute_id);
        const rootInst = (rawInst?.parent_institute_id && rootId)
          ? ((await db.prepare('SELECT id, subscription_end, referred_by FROM institutes WHERE id = ?').bind(rootId).first()) || rawInst)
          : rawInst;
        const base = rootInst?.subscription_end && rootInst.subscription_end > todayISO() ? rootInst.subscription_end : todayISO();
        const nextEnd = (isProrated && rootInst?.subscription_end && rootInst.subscription_end > todayISO()) ? rootInst.subscription_end : addDaysISO(base, days);
        const apPlan = await db.prepare('SELECT code FROM plans WHERE id = ?').bind(pay.plan_id).first();
        const apInt = String(apPlan?.code || '').toLowerCase() === 'enterprise' ? 1 : 0;
        await db.prepare(`UPDATE institutes SET status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'active' END, plan_id = ?, billing_cycle = ?, subscription_end = ?, integration_enabled = ? WHERE id = ? OR parent_institute_id = ?`)
          .bind(pay.plan_id, pay.billing_cycle, nextEnd, apInt, rootId, rootId).run();
        try {
          const refCode = String(rootInst?.referred_by || rawInst?.referred_by || '').trim().toUpperCase();
          const payAmt = Number(pay.amount || 0);
          if (refCode && payAmt > 0) {
            const partner = await db.prepare("SELECT id, tier, commission_rate FROM partners WHERE upper(code) = ? AND status = 'active'").bind(refCode).first();
            if (partner) {
              let eligible = true;
              if (String(partner.tier || 'reseller') === 'referral') {
                const prev = await db.prepare('SELECT COUNT(*) as c FROM partner_commissions WHERE partner_id = ? AND institute_id = ?').bind(partner.id, rootId).first();
                if (Number(prev?.c || 0) > 0) eligible = false;
              }
              if (eligible) {
                const rate = Math.min(50, Math.max(0, Number(partner.commission_rate ?? 30)));
                const commAmt = Math.round((payAmt * rate) / 100);
                const unifiedMatch = pay.trx_id ? await db.prepare('SELECT id FROM payments WHERE lower(trx_id) = lower(?) LIMIT 1').bind(pay.trx_id).first() : null;
                const commPayId = unifiedMatch?.id ? Number(unifiedMatch.id) : (-1 * payId);
                if (commAmt > 0) {
                  await db.prepare(`INSERT OR IGNORE INTO partner_commissions (partner_id, institute_id, payment_id, payment_amount, commission_rate, commission_amount, status) VALUES (?, ?, ?, ?, ?, ?, 'unpaid')`)
                    .bind(partner.id, rootId, commPayId, payAmt, rate, commAmt).run();
                }
              }
            }
          }
        } catch {}
      }
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/payments/clear-legacy' && method === 'POST') {
      const cntRow = await db.prepare('SELECT COUNT(*) as c FROM subscription_payments').first();
      const deleted = Number(cntRow?.c || 0);
      await db.prepare('DELETE FROM subscription_payments').run();
      await logAudit(db, user.email, user.role, 'LEGACY_PAYMENTS_CLEARED', `Cleared ${deleted} legacy subscription payment record(s)`, request);
      return jsonRes({ ok: true, deleted });
    }

    if (path.match(/^\/api\/superadmin\/institutes\/\d+\/handover$/) && method === 'POST') {
      const targetId = Number(path.split('/')[4]);
      const b = await request.json();
      const res = await performPrincipalHandover(db, targetId, b, user, request);
      if (res.error) return jsonRes({ error: res.error }, res.status || 400);
      return jsonRes(res);
    }

    if (path === '/api/superadmin/plan-save' && method === 'POST') {
      const b = await request.json();
      if (b.id) {
        await db.prepare('UPDATE plans SET name_en=?, name_bn=?, price_monthly=?, price_yearly=?, max_students=?, max_teachers=?, features_en=?, features_bn=? WHERE id=?')
          .bind(b.name_en, b.name_bn, Number(b.price_monthly), Number(b.price_yearly), Number(b.max_students), Number(b.max_teachers), b.features_en || '', b.features_bn || '', Number(b.id)).run();
      }
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/backup-now' && method === 'POST') {
      const res = await runAutomaticSnapshot(db, env);
      await logAudit(db, user.email, user.role, 'MANUAL_BACKUP_SNAPSHOT', res.summary, request);
      return jsonRes({ ok: true, ...res });
    }
    if (path.startsWith('/api/superadmin/backup-download/') && method === 'GET') {
      const id = Number(path.split('/').pop());
      const row = await db.prepare('SELECT backup_date, payload_json FROM auto_backups WHERE id = ?').bind(id).first();
      if (!row) return jsonRes({ error: 'Snapshot not found' }, 404);
      try { await sendOwnerAlert(db, 'Security Alert: Backup Downloaded', `${user.email} downloaded full D1 backup #${id} (${row.backup_date}).`); } catch {}
      return jsonRes({ backup_date: row.backup_date, data: await loadBackupPayload(env, JSON.parse(row.payload_json)) });
    }

    if (path === '/api/superadmin/restore-backup' && method === 'POST') {
      const b = await request.json();
      let payload = b.payload || b;
      if (b.backup_id) {
        const snap = await db.prepare('SELECT payload_json FROM auto_backups WHERE id = ?').bind(Number(b.backup_id)).first();
        if (!snap) return jsonRes({ error: 'Backup snapshot not found.' }, 404);
        payload = await loadBackupPayload(env, JSON.parse(snap.payload_json));
      }
      if (!payload || typeof payload !== 'object' || payload.format !== 'Institute360-D1-Snapshot' || !payload.tables || typeof payload.tables !== 'object' || Array.isArray(payload.tables)) {
        return jsonRes({ error: 'Unsupported or invalid Institute360 snapshot. Create a fresh snapshot and try again.' }, 400);
      }
      if (payload.incomplete && !b.force_incomplete) {
        const ft = Array.isArray(payload.failed_tables) ? payload.failed_tables : [];
        return jsonRes({
          error: `WARNING: This backup snapshot is INCOMPLETE (${ft.length || 'some'} table(s) failed during backup${ft.length ? ': ' + ft.join(', ') : ''}). Confirm to force a partial restore.`,
          incomplete: true,
          failed_tables: ft,
          confirm_required: true
        }, 409);
      }
      const tableNames = (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()).results.map(x => x.name);
      const existingTables = new Set(tableNames);
      const restoreEntries = [];
      let totalRows = 0;
      const restorePriority = ['plans','institutes','users','students','teachers','exams','custom_forms','attendance','fees','marks','hifz_progress','payroll','custom_form_submissions'];
      const orderedTables = Object.entries(payload.tables).sort((a, b) => {
        const ai = restorePriority.indexOf(a[0]), bi = restorePriority.indexOf(b[0]);
        return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
      });
      for (const [table, rows] of orderedTables) {
        if (!/^[a-z_][a-z0-9_]*$/i.test(table) || table === 'auto_backups' || !existingTables.has(table) || !Array.isArray(rows)) continue;
        totalRows += rows.length;
        if (totalRows > 100000) return jsonRes({ error: 'Snapshot exceeds the 100,000-row safety limit. Restore in a maintenance window using a segmented export.' }, 413);
        const columns = (await db.prepare(`PRAGMA table_info("${table}")`).all()).results.map(c => c.name);
        if (!columns.length) continue;
        for (const row of rows) {
          if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
          const keys = Object.keys(row).filter(k => columns.includes(k));
          if (!keys.length) continue;
          const sql = `INSERT OR IGNORE INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
          const values = keys.map(k => {
            const value = row[k];
            return value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
          });
          restoreEntries.push(db.prepare(sql).bind(...values));
        }
      }
      let restoredRows = 0;
      for (let i = 0; i < restoreEntries.length; i += 50) {
        const chunk = restoreEntries.slice(i, i + 50);
        try {
          const batchResults = await db.batch(chunk);
          for (const result of batchResults || []) restoredRows += Number(result?.meta?.changes || 0);
        } catch {
          for (const stmt of chunk) {
            try {
              const res = await stmt.run();
              restoredRows += Number(res?.meta?.changes || 0);
            } catch {}
          }
        }
      }
      let restoredPlans = 0, restoredSettings = 0, restoredInsts = 0;
      if (Array.isArray(payload.plans)) {
        for (const p of payload.plans) {
          if (!p.code) continue;
          await db.prepare('UPDATE plans SET price_monthly=?, price_yearly=?, max_students=?, max_teachers=?, features_en=?, features_bn=? WHERE code=?')
            .bind(Number(p.price_monthly||0), Number(p.price_yearly||0), Number(p.max_students||250), Number(p.max_teachers||25), p.features_en||'', p.features_bn||'', String(p.code)).run();
          restoredPlans++;
        }
      }
      if (Array.isArray(payload.settings)) {
        for (const s of payload.settings) {
          if (!s.key) continue;
          await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(String(s.key), String(s.value||'')).run();
          restoredSettings++;
        }
      }
      if (Array.isArray(payload.institutes)) {
        for (const inst of payload.institutes) {
          if (!inst.id) continue;
          await db.prepare('UPDATE institutes SET status=?, subscription_end=? WHERE id=?')
            .bind(String(inst.status||'active'), String(inst.subscription_end||''), Number(inst.id)).run();
          restoredInsts++;
        }
      }
      await logAudit(db, user.email, user.role, 'SA_RESTORE_BACKUP', `Plans:${restoredPlans} Settings:${restoredSettings} Insts:${restoredInsts}`, request);
      try { await sendOwnerAlert(db, 'Security Alert: Database Restored', `${user.email} restored D1 snapshot (Insts: ${restoredInsts}, Rows: ${restoredRows}).`); } catch {}
      const attemptedRows = restoreEntries.length;
      const skippedRows = Math.max(0, attemptedRows - restoredRows);
      return jsonRes({ ok: true, incomplete: Boolean(payload.incomplete), failed_tables: Array.isArray(payload.failed_tables) ? payload.failed_tables : [], restored: { plans: restoredPlans, settings: restoredSettings, institutes: restoredInsts, attempted: attemptedRows, inserted: restoredRows, skipped: skippedRows, table_rows_attempted: attemptedRows } });
    }

    if (path === '/api/superadmin/integrity-check' && method === 'GET') {
      const orphanStudents = (await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0;
      const orphanFees = (await db.prepare('SELECT COUNT(*) as c FROM fees WHERE student_id NOT IN (SELECT id FROM students)').first())?.c || 0;
      const orphanPayments = (await db.prepare('SELECT COUNT(*) as c FROM payments WHERE institute_id IS NOT NULL AND institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0;
      const negativeFees = (await db.prepare('SELECT COUNT(*) as c FROM fees WHERE amount < 0 OR paid_amount < 0 OR due_amount < 0').first())?.c || 0;
      const expiredActive = (await db.prepare("SELECT COUNT(*) as c FROM institutes WHERE status IN ('active','trial') AND subscription_end != '' AND subscription_end < ?").bind(todayISO()).first())?.c || 0;
      const dupTrx = (await db.prepare("SELECT COUNT(*) as c FROM (SELECT lower(trx_id) t FROM payments WHERE trx_id IS NOT NULL AND trx_id != '' GROUP BY lower(trx_id) HAVING COUNT(*) > 1)").first())?.c || 0;
      const idxCount = (await db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").first())?.c || 0;
      const issues = Number(orphanStudents) + Number(orphanFees) + Number(orphanPayments) + Number(negativeFees) + Number(dupTrx);
      return jsonRes({
        ok: issues === 0,
        issues_count: issues,
        checks: { orphanStudents, orphanFees, orphanPayments, negativeFees, expiredActive, dupTrx, activeIndexes: idxCount }
      });
    }

    if (path === '/api/superadmin/integrity-clean' && method === 'POST') {
      let cleaned = 0;
      const orphanTables = [
        'marks', 'hifz_progress', 'fees', 'attendance', 'payroll', 'expenses', 'donations',
        'exams', 'notices', 'routines', 'online_admissions', 'homework', 'boarding_rooms',
        'staff_activity_logs', 'staff_leaves', 'library_books', 'transport_routes',
        'subscription_payments', 'trash_bin', 'institute_addons', 'support_tickets',
        'custom_form_submissions', 'custom_forms', 'students', 'teachers'
      ];
      for (const tbl of orphanTables) {
        try {
          const r = await db.prepare(`DELETE FROM ${tbl} WHERE institute_id NOT IN (SELECT id FROM institutes)`).run();
          cleaned += Number(r?.meta?.changes || 0);
        } catch {}
      }
      try {
        const rf = await db.prepare('DELETE FROM fees WHERE student_id NOT IN (SELECT id FROM students)').run();
        cleaned += Number(rf?.meta?.changes || 0);
      } catch {}
      try {
        const rp = await db.prepare('DELETE FROM payments WHERE institute_id IS NOT NULL AND institute_id NOT IN (SELECT id FROM institutes)').run();
        cleaned += Number(rp?.meta?.changes || 0);
      } catch {}
      await logAudit(db, user.email, user.role, 'DB_ORPHAN_CLEANUP', `Cleaned ${cleaned} orphan record(s)`, request);
      return jsonRes({ ok: true, cleaned });
    }

    // --- v169: 1-CLICK ERROR & BUG DETECTION + AUTO-SOLVER ---
    if (path === '/api/superadmin/auto-diagnose' && method === 'GET') {
      const today = todayISO();
      const nowSec = Math.floor(Date.now() / 1000);
      const orphanStudents = Number((await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0);
      const orphanFees = Number((await db.prepare('SELECT COUNT(*) as c FROM fees WHERE student_id NOT IN (SELECT id FROM students) OR institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0);
      const orphanPayments = Number((await db.prepare('SELECT COUNT(*) as c FROM payments WHERE institute_id IS NOT NULL AND institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0);
      const orphanTotal = orphanStudents + orphanFees + orphanPayments;

      const feeMathBugs = Number((await db.prepare("SELECT COUNT(*) as c FROM fees WHERE amount < 0 OR paid_amount < 0 OR due_amount < 0 OR ABS((amount - paid_amount) - due_amount) > 0.01 OR (due_amount <= 0 AND status NOT IN ('paid','rejected'))").first())?.c || 0);
      const expiredSubs = Number((await db.prepare("SELECT COUNT(*) as c FROM institutes WHERE status IN ('active','trial') AND subscription_end != '' AND subscription_end < ?").bind(today).first())?.c || 0);
      const expiredAddons = Number((await db.prepare("SELECT COUNT(*) as c FROM institute_addons WHERE status = 'active' AND expires_at != '' AND expires_at < ?").bind(today).first())?.c || 0);
      const brokenBranches = Number((await db.prepare('SELECT COUNT(*) as c FROM institutes WHERE parent_institute_id IS NOT NULL AND parent_institute_id NOT IN (SELECT id FROM institutes)').first())?.c || 0);
      const missingApiOrPlan = Number((await db.prepare("SELECT COUNT(*) as c FROM institutes WHERE api_key IS NULL OR api_key = '' OR plan_id NOT IN (SELECT id FROM plans)").first())?.c || 0);
      const expiredTrash = Number((await db.prepare("SELECT COUNT(*) as c FROM trash_bin WHERE expires_at != '' AND expires_at < ?").bind(today).first())?.c || 0);
      const staleRateLimits = Number((await db.prepare('SELECT COUNT(*) as c FROM login_attempts WHERE locked_until > 0 AND locked_until < ?').bind(nowSec).first())?.c || 0);
      const staleTotal = expiredTrash + staleRateLimits;
      const idxCount = Number((await db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").first())?.c || 0);
      const trgCount = Number((await db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='trigger'").first())?.c || 0);
      const schemaMissing = (idxCount < 18 || trgCount < 10) ? 1 : 0;
      const loggedErrors = Number((await db.prepare('SELECT COUNT(*) as c FROM error_logs').first())?.c || 0);
      const recentErrors = (await db.prepare('SELECT id, path, method, message, created_at FROM error_logs ORDER BY id DESC LIMIT 15').all()).results || [];

      const checks = [
        { key: 'orphan_records', label_en: 'Orphan Database Records', label_bn: 'অরফ্যান (অতিরিক্ত/ভাঙা) ডেটাবেস রেকর্ড', count: orphanTotal, auto_fixable: true, detail: `Students: ${orphanStudents}, Fees: ${orphanFees}, Payments: ${orphanPayments}` },
        { key: 'fee_math_bugs', label_en: 'Corrupted / Mismatched Fee Balances', label_bn: 'ফি হিসাব ও নেগেটিভ ব্যালেন্স বাগ', count: feeMathBugs, auto_fixable: true, detail: 'Negative amounts, due != amount - paid, or wrong paid status' },
        { key: 'expired_subs', label_en: 'Overdue Active/Trial Subscriptions', label_bn: 'মেয়াদোত্তীর্ণ অ্যাক্টিভ/ট্রায়াল সাবস্ক্রিপশন', count: expiredSubs, auto_fixable: true, detail: 'Institutes past subscription_end still marked active/trial' },
        { key: 'expired_addons', label_en: 'Expired Add-ons Still Active', label_bn: 'মেয়াদোত্তীর্ণ অ্যাক্টিভ অ্যাড-অন', count: expiredAddons, auto_fixable: true, detail: 'Feature Store add-ons past expires_at' },
        { key: 'broken_branches', label_en: 'Broken Branch Parent Links', label_bn: 'ভাঙা শাখা (Parent Link) রেফারেন্স', count: brokenBranches, auto_fixable: true, detail: 'Branches referencing a deleted main institute' },
        { key: 'missing_api_or_plan', label_en: 'Missing API Keys or Invalid Plan IDs', label_bn: 'মিসিং API Key বা ভুল প্ল্যান আইডি', count: missingApiOrPlan, auto_fixable: true, detail: 'Institutes missing API key or valid plan mapping' },
        { key: 'stale_locks_trash', label_en: 'Expired Trash & Stale Rate-Limit Locks', label_bn: 'মেয়াদোত্তীর্ণ ট্র্যাশ ও পুরনো লগইন লক', count: staleTotal, auto_fixable: true, detail: `Expired trash: ${expiredTrash}, Stale rate limits: ${staleRateLimits}` },
        { key: 'schema_health', label_en: 'D1 Indexes & Integrity Triggers', label_bn: 'D1 ইনডেক্স ও ইন্টিগ্রিটি ট্রিগার হেলথ', count: schemaMissing, auto_fixable: true, detail: `${idxCount} indexes, ${trgCount} triggers active` },
        { key: 'logged_errors', label_en: 'Logged Runtime & Client JS Errors', label_bn: 'লগ হওয়া সার্ভার ও ওয়েবসাইট এরর', count: loggedErrors, auto_fixable: true, detail: loggedErrors ? 'Review recent error log entries below' : 'No runtime or client JS errors' }
      ];
      const totalIssues = checks.reduce((s, c) => s + Number(c.count || 0), 0);
      const failingChecks = checks.filter(c => c.count > 0).length;
      const healthScore = Math.max(0, Math.round(((checks.length - failingChecks) / checks.length) * 100));
      return jsonRes({ ok: totalIssues === 0, total_issues: totalIssues, failing_checks: failingChecks, health_score: healthScore, checks, recent_errors: recentErrors });
    }

    if (path === '/api/superadmin/auto-solve' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const clearErrors = b.clear_errors !== false;
      const today = todayISO();
      const nowSec = Math.floor(Date.now() / 1000);
      const fixed = {
        orphan_records: 0,
        fee_math_bugs: 0,
        expired_subs: 0,
        expired_addons: 0,
        broken_branches: 0,
        missing_api_or_plan: 0,
        stale_locks_trash: 0,
        schema_repaired: false,
        cleared_errors: 0
      };

      // 1. Clean orphan records
      const orphanTables = [
        'marks', 'hifz_progress', 'fees', 'attendance', 'payroll', 'expenses', 'donations',
        'exams', 'notices', 'routines', 'online_admissions', 'homework', 'boarding_rooms',
        'staff_activity_logs', 'staff_leaves', 'library_books', 'transport_routes',
        'subscription_payments', 'trash_bin', 'institute_addons', 'support_tickets',
        'custom_form_submissions', 'custom_forms', 'principal_history', 'students', 'teachers'
      ];
      for (const tbl of orphanTables) {
        try {
          const r = await db.prepare(`DELETE FROM ${tbl} WHERE institute_id NOT IN (SELECT id FROM institutes)`).run();
          fixed.orphan_records += Number(r?.meta?.changes || 0);
        } catch {}
      }
      try {
        const rf = await db.prepare('DELETE FROM fees WHERE student_id NOT IN (SELECT id FROM students)').run();
        fixed.orphan_records += Number(rf?.meta?.changes || 0);
      } catch {}
      try {
        const rp = await db.prepare('DELETE FROM payments WHERE institute_id IS NOT NULL AND institute_id NOT IN (SELECT id FROM institutes)').run();
        fixed.orphan_records += Number(rp?.meta?.changes || 0);
      } catch {}

      // 2. Auto-repair fee math & negative balances
      try {
        const rNeg = await db.prepare(`UPDATE fees SET
          amount = CASE WHEN amount < 0 THEN 0 ELSE amount END,
          paid_amount = CASE WHEN paid_amount < 0 THEN 0 ELSE paid_amount END
          WHERE amount < 0 OR paid_amount < 0`).run();
        fixed.fee_math_bugs += Number(rNeg?.meta?.changes || 0);
        const rDue = await db.prepare(`UPDATE fees SET
          due_amount = CASE WHEN (amount - paid_amount) < 0 THEN 0 ELSE (amount - paid_amount) END,
          status = CASE
            WHEN status = 'rejected' THEN 'rejected'
            WHEN (amount - paid_amount) <= 0 THEN 'paid'
            WHEN paid_amount > 0 THEN 'partial'
            ELSE 'unpaid'
          END
          WHERE due_amount < 0 OR ABS((amount - paid_amount) - due_amount) > 0.01 OR (due_amount <= 0 AND status NOT IN ('paid','rejected'))`).run();
        fixed.fee_math_bugs += Number(rDue?.meta?.changes || 0);
      } catch {}

      // 3. Sync expired active/trial subscriptions
      try {
        const rSub = await db.prepare("UPDATE institutes SET status = 'expired' WHERE status IN ('active','trial') AND subscription_end != '' AND subscription_end < ?").bind(today).run();
        fixed.expired_subs = Number(rSub?.meta?.changes || 0);
      } catch {}

      // 4. Sync expired active add-ons
      try {
        const rAd = await db.prepare("UPDATE institute_addons SET status = 'expired' WHERE status = 'active' AND expires_at != '' AND expires_at < ?").bind(today).run();
        fixed.expired_addons = Number(rAd?.meta?.changes || 0);
      } catch {}

      // 5. Repair broken branch parent links
      try {
        const rBr = await db.prepare('UPDATE institutes SET parent_institute_id = NULL WHERE parent_institute_id IS NOT NULL AND parent_institute_id NOT IN (SELECT id FROM institutes)').run();
        fixed.broken_branches = Number(rBr?.meta?.changes || 0);
      } catch {}

      // 6. Repair missing API keys & invalid plan_id
      try {
        const defaultPlan = await db.prepare("SELECT id FROM plans WHERE code = 'starter' ORDER BY id ASC LIMIT 1").first();
        const fallbackPlanId = Number(defaultPlan?.id || 1);
        const badInsts = (await db.prepare("SELECT id, api_key, plan_id FROM institutes WHERE api_key IS NULL OR api_key = '' OR plan_id NOT IN (SELECT id FROM plans)").all()).results || [];
        for (const bi of badInsts) {
          const newKey = bi.api_key && String(bi.api_key).trim() ? bi.api_key : genApiKey();
          const hasPlan = await db.prepare('SELECT id FROM plans WHERE id = ?').bind(bi.plan_id).first();
          const newPlanId = hasPlan ? bi.plan_id : fallbackPlanId;
          await db.prepare('UPDATE institutes SET api_key = ?, plan_id = ? WHERE id = ?').bind(newKey, newPlanId, bi.id).run();
          fixed.missing_api_or_plan++;
        }
      } catch {}

      // 7. Purge expired trash bin & stale rate-limit locks
      try {
        const rTr = await db.prepare("DELETE FROM trash_bin WHERE expires_at != '' AND expires_at < ?").bind(today).run();
        const rRl = await db.prepare('DELETE FROM login_attempts WHERE locked_until > 0 AND locked_until < ?').bind(nowSec).run();
        fixed.stale_locks_trash = Number(rTr?.meta?.changes || 0) + Number(rRl?.meta?.changes || 0);
      } catch {}

      // 8. Verify / repair schema indexes & triggers
      try {
        const idxCount = Number((await db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").first())?.c || 0);
        const trgCount = Number((await db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='trigger'").first())?.c || 0);
        if (idxCount < 18 || trgCount < 10) {
          await ensureSchema(db);
          fixed.schema_repaired = true;
        }
      } catch {}

      // 9. Clear resolved error logs if requested
      if (clearErrors) {
        try {
          const rEr = await db.prepare('DELETE FROM error_logs').run();
          fixed.cleared_errors = Number(rEr?.meta?.changes || 0);
        } catch {}
      }

      const totalFixed = fixed.orphan_records + fixed.fee_math_bugs + fixed.expired_subs + fixed.expired_addons + fixed.broken_branches + fixed.missing_api_or_plan + fixed.stale_locks_trash + fixed.cleared_errors + (fixed.schema_repaired ? 1 : 0);
      await logAudit(db, user.email, user.role, 'AUTO_SOLVE_ALL', `1-Click Auto-Solver fixed ${totalFixed} item(s): ${JSON.stringify(fixed)}`, request);
      return jsonRes({ ok: true, total_fixed: totalFixed, fixed });
    }

    if (path === '/api/superadmin/error-logs/clear' && method === 'POST') {
      await db.prepare('DELETE FROM error_logs').run();
      await logAudit(db, user.email, user.role, 'ERROR_LOGS_CLEARED', 'Marked all detected website issues as resolved', request);
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/reconciliation' && method === 'GET') {
      const payRows = (await db.prepare('SELECT payment_category, status, COUNT(*) as cnt, COALESCE(SUM(base_amount),0) as base_sum, COALESCE(SUM(charge_amount),0) as chg_sum, COALESCE(SUM(total_amount),0) as tot_sum FROM payments GROUP BY payment_category, status').all()).results;
      const subRows = (await db.prepare('SELECT status, COUNT(*) as cnt, COALESCE(SUM(amount),0) as tot_sum FROM subscription_payments GROUP BY status').all()).results;
      const feeSummary = await db.prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(paid_amount),0) as paid_sum, COALESCE(SUM(due_amount),0) as due_sum FROM fees').first();
      const pendingReview = (await db.prepare("SELECT p.id, p.payment_ref, p.payment_category, p.total_amount, p.trx_id, p.status, i.code as institute_code FROM payments p LEFT JOIN institutes i ON p.institute_id = i.id WHERE p.status IN ('pending','under_review') ORDER BY p.id DESC LIMIT 50").all()).results;
      return jsonRes({ payments_breakdown: payRows, legacy_subscriptions: subRows, fees_summary: feeSummary, pending_review: pendingReview });
    }

    if (path === '/api/superadmin/system-health' && method === 'GET') {
      const tCounts = {};
      for (const tb of ['institutes','users','students','teachers','fees','payments','audit_logs','error_logs']) {
        tCounts[tb] = (await db.prepare(`SELECT COUNT(*) as c FROM ${tb}`).first())?.c || 0;
      }
      const recentErrors = (await db.prepare('SELECT * FROM error_logs ORDER BY id DESC LIMIT 30').all()).results;
      const migrations = (await db.prepare('SELECT * FROM schema_migrations ORDER BY applied_at DESC').all()).results;
      return jsonRes({ status: 'healthy', timestamp: new Date().toISOString(), counts: tCounts, recent_errors: recentErrors, migrations });
    }

    if (path === '/api/superadmin/lead-action' && method === 'POST') {
      const b = await request.json();
      if (b.action === 'delete') await db.prepare('DELETE FROM lead_inquiries WHERE id = ?').bind(Number(b.id)).run();
      else await db.prepare('UPDATE lead_inquiries SET status = ? WHERE id = ?').bind(String(b.status || 'contacted'), Number(b.id)).run();
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/settings-save' && method === 'POST') {
      const b = await request.json();
      for (const [k, v] of Object.entries(b)) {
        await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(v ?? '')).run();
      }
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/test-alert' && method === 'POST') {
      const channels = await sendOwnerAlert(db, 'Test Notification', 'Your Institute360 Telegram / WhatsApp auto-alert integration is active!');
      if (!channels.length) return jsonRes({ error: 'Configure Telegram Bot Token + Chat ID or WhatsApp Webhook URL first, then Save.' }, 400);
      return jsonRes({ ok: true, channels });
    }

    if (path === '/api/superadmin/maintenance-broadcast' && method === 'POST') {
      const b = await request.json();
      const msg = String(b.message || '').trim();
      if (msg.length < 5) return jsonRes({ error: 'Broadcast message is required.' }, 400);
      const waHookRow = await db.prepare("SELECT value FROM settings WHERE key = 'whatsapp_broadcast_api_url'").first();
      const hookUrl = String(waHookRow?.value || '').trim();
      if (!hookUrl) return jsonRes({ error: 'Configure WhatsApp Broadcast API URL (with {phone} and {text}) in Settings first, or use 1-Click WhatsApp buttons.' }, 400);
      const insts = (await db.prepare("SELECT id, code, name_en, phone FROM institutes WHERE status IN ('active','trial') AND phone != '' AND code NOT IN ('SCH101','QWM303','ALI202')").all()).results || [];
      let sent = 0, failed = 0;
      for (const it of insts) {
        const cleanPhone = String(it.phone || '').replace(/[^0-9]/g, '');
        if (cleanPhone.length < 10) continue;
        const bdPhone = cleanPhone.startsWith('880') ? cleanPhone : (cleanPhone.startsWith('0') ? '88' + cleanPhone : '880' + cleanPhone);
        const personalMsg = msg.replace(/\{institute\}/gi, `${it.name_en} (${it.code})`);
        try {
          if (hookUrl.includes('{phone}') || hookUrl.includes('{text}')) {
            const u = hookUrl.replace(/\{phone\}/g, encodeURIComponent(bdPhone)).replace(/\{text\}/g, encodeURIComponent(personalMsg));
            const r = await fetch(u, { method: 'GET' });
            if (r.ok) sent++; else failed++;
          } else {
            const r = await fetch(hookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: bdPhone, institute_code: it.code, message: personalMsg }) });
            if (r.ok) sent++; else failed++;
          }
        } catch { failed++; }
      }
      await logAudit(db, user.email, user.role, 'MAINTENANCE_WA_BROADCAST', `Sent: ${sent}, Failed: ${failed}`, request);
      return jsonRes({ ok: true, sent, failed, total: insts.length });
    }

    if (path === '/api/superadmin/promo-codes' && method === 'POST') {
      const b = await request.json();
      const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (code.length < 3) return jsonRes({ error: 'Promo code must be at least 3 characters (letters/numbers).' }, 400);
      const dType = b.discount_type === 'fixed' ? 'fixed' : 'percent';
      const dVal = Math.max(1, Number(b.discount_value || 10));
      const maxUses = Math.max(0, Number(b.max_uses || 0));
      const exp = String(b.expires_at || '').trim();
      const note = String(b.note || '').trim().slice(0, 160);
      const partnerName = String(b.partner_name || '').trim().slice(0, 120);
      const commPct = Math.min(50, Math.max(0, Number(b.commission_percent || 0)));
      const appPlan = ['ALL', 'starter', 'standard', 'enterprise'].includes(String(b.applicable_plan || 'ALL')) ? String(b.applicable_plan || 'ALL') : 'ALL';
      await db.prepare(`INSERT INTO promo_codes (code, discount_type, discount_value, max_uses, expires_at, note, partner_name, commission_percent, applicable_plan, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(code) DO UPDATE SET discount_type=excluded.discount_type, discount_value=excluded.discount_value, max_uses=excluded.max_uses, expires_at=excluded.expires_at, note=excluded.note, partner_name=excluded.partner_name, commission_percent=excluded.commission_percent, applicable_plan=excluded.applicable_plan, is_active=1`)
        .bind(code, dType, dVal, maxUses, exp, note, partnerName, commPct, appPlan).run();
      await logAudit(db, user.email, user.role, 'PROMO_CODE_SAVED', `${code} (${dType === 'fixed' ? '৳' + dVal : dVal + '%'})`, request);
      return jsonRes({ ok: true, code });
    }

    if (path === '/api/superadmin/promo-codes/action' && method === 'POST') {
      const b = await request.json();
      const pid = Number(b.id);
      if (b.action === 'delete') {
        if (saRole !== 'owner') return jsonRes({ error: 'Only Platform Owner can permanently delete an institute.' }, 403);
        try { await sendOwnerAlert(db, 'Security Alert: Institute Deleted', `${user.email} permanently deleted Institute ID #${b.id}.`); } catch {}
        await db.prepare('DELETE FROM promo_codes WHERE id = ?').bind(pid).run();
      } else if (b.action === 'toggle') {
        await db.prepare('UPDATE promo_codes SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?').bind(pid).run();
      }
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/partner-payouts' && method === 'POST') {
      const b = await request.json();
      const promoId = Number(b.promo_id || 0);
      const amt = Math.round(Number(b.amount || 0));
      if (!promoId || amt <= 0) return jsonRes({ error: 'Valid promo code and payout amount required.' }, 400);
      const pc = await db.prepare('SELECT * FROM promo_codes WHERE id = ?').bind(promoId).first();
      if (!pc) return jsonRes({ error: 'Promo code not found.' }, 404);
      const paidDate = String(b.paid_date || todayISO()).trim();
      await db.prepare(`INSERT INTO partner_payouts (promo_id, promo_code, partner_name, amount, method, trx_id, note, paid_date, paid_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(pc.id, pc.code, pc.partner_name || 'Partner', amt, String(b.method || 'bKash').trim(), String(b.trx_id || '').trim(), String(b.note || '').trim().slice(0, 180), paidDate, user.email).run();
      await logAudit(db, user.email, user.role, 'PARTNER_COMMISSION_PAID', `${pc.code} (${pc.partner_name || 'Partner'}) | ৳${amt} via ${b.method || 'bKash'}`, request);
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/addons' && method === 'POST') {
      const b = await request.json();
      const fKey = String(b.feature_key || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
      if (fKey.length < 2 || !String(b.name_en || '').trim()) return jsonRes({ error: 'Feature key and English name are required.' }, 400);
      const bType = ['monthly', 'yearly', 'one_time'].includes(b.billing_type) ? b.billing_type : 'monthly';
      const price = Math.max(0, Math.round(Number(b.price_bdt || 0)));
      const qS = Math.max(0, Math.round(Number(b.quota_students || 0)));
      const qT = Math.max(0, Math.round(Number(b.quota_teachers || 0)));
      await db.prepare(`INSERT INTO addon_catalog (feature_key, name_en, name_bn, description_en, description_bn, category, billing_type, price_bdt, quota_students, quota_teachers, is_active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT(feature_key) DO UPDATE SET name_en=excluded.name_en, name_bn=excluded.name_bn, description_en=excluded.description_en, description_bn=excluded.description_bn, category=excluded.category, billing_type=excluded.billing_type, price_bdt=excluded.price_bdt, quota_students=excluded.quota_students, quota_teachers=excluded.quota_teachers, is_active=1`)
        .bind(fKey, String(b.name_en).trim(), String(b.name_bn || '').trim(), String(b.description_en || '').trim(), String(b.description_bn || '').trim(), String(b.category || 'feature').trim(), bType, price, qS, qT, Number(b.sort_order || 20)).run();
      await logAudit(db, user.email, user.role, 'ADDON_CATALOG_SAVED', `${fKey} | ৳${price} (${bType})`, request);
      return jsonRes({ ok: true, feature_key: fKey });
    }

    if (path === '/api/superadmin/addons/toggle' && method === 'POST') {
      const b = await request.json();
      const id = Number(b.id);
      if (b.action === 'delete') {
        await db.prepare('DELETE FROM addon_catalog WHERE id = ?').bind(id).run();
      } else {
        await db.prepare('UPDATE addon_catalog SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?').bind(id).run();
      }
      await logAudit(db, user.email, user.role, 'ADDON_CATALOG_UPDATED', `Addon #${id} (${b.action || 'toggle'})`, request);
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/institute-addons/grant' && method === 'POST') {
      const b = await request.json();
      const targetInstId = Number(b.institute_id);
      const addonId = Number(b.addon_id);
      if (!targetInstId || !addonId) return jsonRes({ error: 'Institute and Add-on are required.' }, 400);
      const addon = await db.prepare('SELECT * FROM addon_catalog WHERE id = ?').bind(addonId).first();
      if (!addon) return jsonRes({ error: 'Add-on not found in catalog.' }, 404);
      const fee = Math.max(0, Math.round(Number(b.fee_paid ?? addon.price_bdt ?? 0)));
      const exp = String(b.expires_at || '').trim();
      const note = String(b.note || '').trim().slice(0, 200);
      await db.prepare(`INSERT INTO institute_addons (institute_id, addon_id, feature_key, status, fee_paid, payment_method, trx_id, note, granted_by, starts_at, expires_at) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`)
        .bind(targetInstId, addon.id, addon.feature_key, fee, String(b.payment_method || 'Admin Grant').trim(), String(b.trx_id || '').trim(), note, user.email, todayISO(), exp).run();
      await logAudit(db, user.email, user.role, 'INSTITUTE_ADDON_GRANTED', `Inst #${targetInstId} | ${addon.feature_key} | ৳${fee} | Exp: ${exp || 'Lifetime'}`, request);
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/institute-addons/action' && method === 'POST') {
      const b = await request.json();
      const id = Number(b.id);
      const row = await db.prepare('SELECT * FROM institute_addons WHERE id = ?').bind(id).first();
      if (!row) return jsonRes({ error: 'Add-on record not found.' }, 404);
      if (b.action === 'approve') {
        const addon = await db.prepare('SELECT billing_type FROM addon_catalog WHERE id = ?').bind(row.addon_id).first();
        let exp = String(b.expires_at || row.expires_at || '').trim();
        if (!exp && addon) {
          if (addon.billing_type === 'monthly') exp = addDaysISO(todayISO(), 30);
          else if (addon.billing_type === 'yearly') exp = addDaysISO(todayISO(), 365);
        }
        await db.prepare("UPDATE institute_addons SET status = 'active', granted_by = ?, starts_at = ?, expires_at = ? WHERE id = ?")
          .bind(user.email, todayISO(), exp, id).run();
      } else if (b.action === 'revoke') {
        await db.prepare("UPDATE institute_addons SET status = 'revoked', granted_by = ? WHERE id = ?").bind(user.email, id).run();
      } else if (b.action === 'delete') {
        await db.prepare('DELETE FROM institute_addons WHERE id = ?').bind(id).run();
      }
      await logAudit(db, user.email, user.role, 'INSTITUTE_ADDON_ACTION', `Record #${id} -> ${b.action}`, request);
      return jsonRes({ ok: true });
    }

    if (path === '/api/superadmin/tickets/reply' && method === 'POST') {
      const b = await request.json();
      const tid = Number(b.id);
      const status = ['open', 'in_progress', 'resolved'].includes(b.status) ? b.status : 'resolved';
      const reply = String(b.admin_reply || '').trim();
      await db.prepare("UPDATE support_tickets SET admin_reply = ?, status = ?, replied_by = ?, replied_at = datetime('now') WHERE id = ?")
        .bind(reply, status, user.email, tid).run();
      await logAudit(db, user.email, user.role, 'TICKET_REPLIED', `Ticket #${tid} -> ${status}`, request);
      return jsonRes({ ok: true });
    }
  }

  // --- MAINTENANCE MODE GUARD FOR TENANTS ---
  if (user.role !== 'superadmin') {
    const mState = await getMaintenanceState(db);
    if (mState.active && !(await hasMaintenanceBypass(request, env))) {
      return jsonRes({ error: mState.message, maintenance: true, maintenance_eta: mState.eta }, 503);
    }
  }

  // --- TENANT ROUTES ---
  const instId = user.institute_id;
  if (!instId) return jsonRes({ error: 'No institution linked to this account' }, 403);
  const inst = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(instId).first();
  if (!inst) return jsonRes({ error: 'Institute not found.' }, 404);

  if (method !== 'GET' && path !== '/api/tenant/subscription-pay') {
    if (inst.status === 'suspended' || inst.status === 'expired') {
      return jsonRes({ error: 'Subscription is suspended or expired. Renew to edit records.' }, 403);
    }
  }

  // --- SERVER-SIDE RBAC ENFORCEMENT (Teacher & Accountant Restrictions) ---
  if (method !== 'GET') {
    const isFinancePath = path.startsWith('/api/tenant/fees') || path.startsWith('/api/tenant/donations') || path.startsWith('/api/tenant/payroll') || path.startsWith('/api/tenant/expenses') || path === '/api/tenant/subscription-pay';
    const isAdminOnlyPath = path === '/api/tenant/institute-profile' || path === '/api/tenant/document-signatures' || path === '/api/tenant/principal-handover' || path === '/api/tenant/branches' || path === '/api/tenant/switch-branch' || path === '/api/tenant/integration-settings' || path.startsWith('/api/tenant/staff-users') || path.startsWith('/api/tenant/admissions') || path.startsWith('/api/tenant/teachers');
    const isAcademicPath = path.startsWith('/api/tenant/students') || path.startsWith('/api/tenant/attendance') || path.startsWith('/api/tenant/exams') || path.startsWith('/api/tenant/marks') || path.startsWith('/api/tenant/hifz') || path.startsWith('/api/tenant/homework') || path.startsWith('/api/tenant/boarding-rooms');
    if (user.role === 'teacher' && (isFinancePath || isAdminOnlyPath)) {
      return jsonRes({ error: 'Teachers do not have permission for financial or admin settings.' }, 403);
    }
    if (user.role === 'manager' && (path === '/api/tenant/institute-profile' || path === '/api/tenant/document-signatures' || path === '/api/tenant/principal-handover' || path === '/api/tenant/branches' || path === '/api/tenant/switch-branch' || path === '/api/tenant/integration-settings' || path.startsWith('/api/tenant/staff-users'))) {
      return jsonRes({ error: 'Only Institute Admin can modify branding, integration, or staff login accounts.' }, 403);
    }
    if (user.role === 'accountant' && (isAcademicPath || isAdminOnlyPath)) {
      return jsonRes({ error: 'Accountants do not have permission for academic or admin settings.' }, 403);
    }
  }

  // --- STRICT ADMIN-ONLY DELETE LOCK + MANDATORY DELETE REASON ---
  let deleteReasonNote = '';
  if (method === 'DELETE' && path.startsWith('/api/tenant/')) {
    if (!['admin', 'superadmin'].includes(user.role)) {
      return jsonRes({ error: 'Only Institute Admin can delete records.' }, 403);
    }
    let rawReason = String(request.headers.get('X-Delete-Reason') || '').trim();
    try { rawReason = decodeURIComponent(rawReason); } catch {}
    if (rawReason.length < 3) {
      return jsonRes({ error: 'Delete reason/note (min 3 characters) is required before deleting any record.' }, 400);
    }
    deleteReasonNote = rawReason.slice(0, 300);
    await logAudit(db, user.email, user.role, 'TENANT_RECORD_DELETE', `${path} | Reason: ${deleteReasonNote}`, request);
  }


  const TRASH_TABLE_MAP = {
    students: 'students',
    teachers: 'teachers',
    fees: 'fees',
    donations: 'donations',
    exams: 'exams',
    hifz: 'hifz_progress',
    payroll: 'payroll',
    expenses: 'expenses',
    notices: 'notices',
    routines: 'routines',
    'boarding-rooms': 'boarding_rooms',
    library: 'library_books',
    transport: 'transport_routes',
    homework: 'homework',
    admissions: 'online_admissions',
    staff_leaves: 'staff_leaves',
    'staff-users': 'users'
  };

  async function softDeleteToTrash(entityType, recordId, titleHint, reasonStr) {
    const tbl = TRASH_TABLE_MAP[entityType];
    if (!tbl) return;
    const row = await db.prepare(`SELECT * FROM ${tbl} WHERE id = ? AND institute_id = ?`).bind(recordId, instId).first();
    if (!row) return;
    const payload = { ...row };
    if (entityType === 'exams') {
      payload._marks = (await db.prepare('SELECT * FROM marks WHERE exam_id = ? AND institute_id = ?').bind(recordId, instId).all()).results || [];
    }
    const label = titleHint || row.name || row.title_en || row.title || row.receipt_no || row.applicant_name || row.route_name || row.room_no || row.subject || `${entityType} #${recordId}`;
    const expDate = addDaysISO(todayISO(), 30);
    await db.prepare(`INSERT INTO trash_bin (institute_id, entity_type, record_id, title, record_json, delete_reason, deleted_by_email, deleted_by_name, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, entityType, Number(recordId), String(label).slice(0, 160), JSON.stringify(payload), String(reasonStr || '').slice(0, 300), user.email, user.name || user.email, expDate).run();
  }

  // --- AUTO-LOG TENANT STAFF ACTIONS ---
  if (method !== 'GET' && path.startsWith('/api/tenant/')) {
    const cleanAct = path.replace('/api/tenant/', '').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const actDetail = deleteReasonNote
      ? `Performed by ${user.name} (${user.role}) | Reason: ${deleteReasonNote}`
      : `Performed by ${user.name} (${user.role})`;
    await logStaffActivity(db, instId, user, `${method}_${cleanAct}`, actDetail, request);
  }

  if (path === '/api/tenant/bootstrap' && method === 'GET') {
    const institute = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(instId).first();
    const plans = (await db.prepare('SELECT * FROM plans WHERE is_active = 1 ORDER BY sort_order ASC').all()).results;
    const settingsRows = (await db.prepare('SELECT key, value FROM settings').all()).results;
    const settings = Object.fromEntries(settingsRows.filter(r => !/(secret|token|password|api.?key|credential|private|webhook)/i.test(String(r.key))).map(r => [r.key, r.value]));
    if (institute && !['admin', 'superadmin'].includes(user.role)) { delete institute.api_key; delete institute.sms_api_key; }
    let students = (await db.prepare('SELECT * FROM students WHERE institute_id = ? ORDER BY id DESC').bind(instId).all()).results;
    const teachers = (await db.prepare('SELECT * FROM teachers WHERE institute_id = ? ORDER BY id DESC').bind(instId).all()).results;
    let attendance = (await db.prepare('SELECT * FROM attendance WHERE institute_id = ? ORDER BY att_date DESC, id DESC LIMIT 500').bind(instId).all()).results;
    let fees = (await db.prepare('SELECT * FROM fees WHERE institute_id = ? ORDER BY id DESC LIMIT 500').bind(instId).all()).results;
    let donations = (await db.prepare('SELECT * FROM donations WHERE institute_id = ? ORDER BY id DESC LIMIT 300').bind(instId).all()).results;
    let exams = (await db.prepare('SELECT * FROM exams WHERE institute_id = ? ORDER BY id DESC').bind(instId).all()).results;
    let marks = (await db.prepare('SELECT * FROM marks WHERE institute_id = ? ORDER BY id DESC LIMIT 1000').bind(instId).all()).results;
    let hifz = (await db.prepare('SELECT * FROM hifz_progress WHERE institute_id = ? ORDER BY record_date DESC, id DESC LIMIT 300').bind(instId).all()).results;
    let payroll = (await db.prepare('SELECT * FROM payroll WHERE institute_id = ? ORDER BY id DESC LIMIT 300').bind(instId).all()).results;
    let expenses = (await db.prepare('SELECT * FROM expenses WHERE institute_id = ? ORDER BY expense_date DESC, id DESC LIMIT 300').bind(instId).all()).results;
    if (user.role === 'teacher') {
      const myT = teachers.find(t => (user.email && t.email && t.email.toLowerCase() === user.email.toLowerCase()) || (user.phone && t.phone && t.phone === user.phone) || (user.name && t.name && t.name.toLowerCase() === user.name.toLowerCase()));
      payroll = myT ? payroll.filter(p => Number(p.teacher_id) === Number(myT.id)) : [];
    }
    const notices = (await db.prepare('SELECT * FROM notices WHERE institute_id = ? ORDER BY is_pinned DESC, id DESC').bind(instId).all()).results;
    let routines = (await db.prepare('SELECT * FROM routines WHERE institute_id = ? ORDER BY class_name, day_name, period_no').bind(instId).all()).results;
    let admissions = (await db.prepare('SELECT * FROM online_admissions WHERE institute_id = ? ORDER BY id DESC LIMIT 200').bind(instId).all()).results;
    let homework = (await db.prepare('SELECT * FROM homework WHERE institute_id = ? ORDER BY id DESC LIMIT 200').bind(instId).all()).results;
    const boardingRooms = (await db.prepare('SELECT * FROM boarding_rooms WHERE institute_id = ? ORDER BY room_no ASC').bind(instId).all()).results;
    const libraryBooks = (await db.prepare('SELECT * FROM library_books WHERE institute_id = ? ORDER BY id DESC LIMIT 300').bind(instId).all()).results;
    const transportRoutes = (await db.prepare('SELECT * FROM transport_routes WHERE institute_id = ? ORDER BY id DESC LIMIT 100').bind(instId).all()).results;
    if (user.role === 'teacher') {
      const assignedClass = String(user.assigned_class || 'ALL').trim();
      if (assignedClass && assignedClass.toUpperCase() !== 'ALL') {
        students = students.filter(st => String(st.class_name || '').toLowerCase() === assignedClass.toLowerCase());
        const visibleIds = new Set(students.map(st => Number(st.id)));
        attendance = attendance.filter(a => (a.target_type === 'student' && visibleIds.has(Number(a.target_id))) || (a.target_type === 'teacher' && Number(a.target_id) === Number(user.id)));
        marks = marks.filter(m => visibleIds.has(Number(m.student_id)));
        hifz = hifz.filter(h => visibleIds.has(Number(h.student_id)));
        fees = []; donations = []; expenses = [];
        exams = exams.filter(e => String(e.class_name || '').toLowerCase() === assignedClass.toLowerCase());
      } else {
        fees = []; donations = []; expenses = [];
      }
      admissions.length = 0;
      if (assignedClass && assignedClass.toUpperCase() !== 'ALL') {
        routines = routines.filter(r => String(r.class_name || '').toLowerCase() === assignedClass.toLowerCase());
        homework = homework.filter(h => String(h.class_name || '').toLowerCase() === assignedClass.toLowerCase());
      }
    } else if (user.role === 'accountant') {
      attendance = []; exams = []; marks = []; hifz = []; routines = []; homework = []; admissions = [];
      students = students.map(st => ({ id: st.id, student_uid: st.student_uid, name: st.name, class_name: st.class_name, section: st.section, roll_no: st.roll_no, status: st.status }));
    } else if (user.role !== 'admin' && user.role !== 'superadmin') {
      fees = []; donations = []; expenses = []; payroll = [];
    }
    const staffUsers = user.role === 'admin' ? (await db.prepare('SELECT id, name, email, phone, role, staff_uid, designation, assigned_class, last_login_at, login_count, login_approved, totp_enabled, status, created_at FROM users WHERE institute_id = ? ORDER BY id DESC').bind(instId).all()).results : [];
    const staffActivities = user.role === 'admin' ? (await db.prepare('SELECT * FROM staff_activity_logs WHERE institute_id = ? ORDER BY id DESC LIMIT 120').bind(instId).all()).results : [];
    const staffLeaves = user.role === 'admin'
      ? (await db.prepare('SELECT * FROM staff_leaves WHERE institute_id = ? ORDER BY id DESC LIMIT 100').bind(instId).all()).results
      : (await db.prepare('SELECT * FROM staff_leaves WHERE institute_id = ? AND user_id = ? ORDER BY id DESC LIMIT 30').bind(instId, user.id).all()).results;
    let payments = (await db.prepare('SELECT * FROM subscription_payments WHERE institute_id = ? ORDER BY id DESC').bind(instId).all()).results;
    let unifiedPayments = (await db.prepare('SELECT p.*, s.name as student_name, s.roll_no as student_roll, s.class_name as student_class FROM payments p LEFT JOIN students s ON p.student_id = s.id WHERE p.institute_id = ? ORDER BY p.id DESC LIMIT 200').bind(instId).all()).results;
    // Financial transaction details are limited to institute administrators.
    if (!['admin', 'superadmin', 'accountant'].includes(user.role)) { payments = []; unifiedPayments = []; }
    if (['admin', 'superadmin'].includes(user.role)) {
      try { await db.prepare('DELETE FROM trash_bin WHERE institute_id = ? AND expires_at < ?').bind(instId, todayISO()).run(); } catch {}
    }
    const trash = ['admin', 'superadmin'].includes(user.role)
      ? (await db.prepare('SELECT id, entity_type, record_id, title, delete_reason, deleted_by_name, deleted_at, expires_at FROM trash_bin WHERE institute_id = ? AND expires_at >= ? ORDER BY id DESC LIMIT 100').bind(instId, todayISO()).all()).results
      : [];
    const addonCatalog = (await db.prepare('SELECT * FROM addon_catalog WHERE is_active = 1 ORDER BY sort_order ASC, id ASC').all()).results || [];
    const myAddons = (await db.prepare('SELECT ia.*, ac.name_en as addon_name_en, ac.name_bn as addon_name_bn, ac.billing_type, ac.quota_students, ac.quota_teachers FROM institute_addons ia LEFT JOIN addon_catalog ac ON ia.addon_id = ac.id WHERE ia.institute_id = ? ORDER BY ia.id DESC').bind(instId).all()).results || [];
    const effectiveLimits = await getEffectiveLimits(db, institute);
    if (institute) institute.white_label = await isWhiteLabelActive(db, instId);
    const supportTickets = (await db.prepare('SELECT * FROM support_tickets WHERE institute_id = ? ORDER BY id DESC LIMIT 50').bind(instId).all()).results || [];
    const customForms = ['admin', 'manager', 'superadmin'].includes(user.role)
      ? ((await db.prepare('SELECT cf.*, (SELECT COUNT(*) FROM custom_form_submissions s WHERE s.form_id = cf.id) as submission_count FROM custom_forms cf WHERE cf.institute_id = ? ORDER BY cf.id DESC').bind(instId).all()).results || [])
      : [];
    const formSubmissions = ['admin', 'manager', 'superadmin'].includes(user.role)
      ? ((await db.prepare('SELECT * FROM custom_form_submissions WHERE institute_id = ? ORDER BY id DESC LIMIT 500').bind(instId).all()).results || [])
      : [];
    const principalHistory = (await db.prepare('SELECT * FROM principal_history WHERE institute_id = ? ORDER BY id DESC LIMIT 30').bind(instId).all()).results || [];
    const homeInstId = Number(user.home_institute_id || user.institute_id || instId);
    const homeInstMeta = await db.prepare('SELECT id, parent_institute_id FROM institutes WHERE id = ?').bind(homeInstId).first();
    const isRootAdmin = user.role === 'admin' && homeInstMeta && !homeInstMeta.parent_institute_id;
    const rootInstId = Number(institute?.parent_institute_id || instId);
    const branches = isRootAdmin
      ? ((await db.prepare(`SELECT i.id, i.code, i.name_en, i.name_bn, i.branch_name, i.address, i.phone, i.status, i.parent_institute_id,
          (SELECT COUNT(*) FROM students s WHERE s.institute_id = i.id AND s.status = 'active') as student_count,
          (SELECT COUNT(*) FROM teachers t WHERE t.institute_id = i.id AND t.status = 'active') as teacher_count,
          (SELECT COALESCE(SUM(f.paid_amount), 0) FROM fees f WHERE f.institute_id = i.id AND f.status != 'rejected') as total_collected,
          (SELECT COALESCE(SUM(f.due_amount), 0) FROM fees f WHERE f.institute_id = i.id AND f.status != 'rejected') as total_due
        FROM institutes i WHERE i.id = ? OR i.parent_institute_id = ? ORDER BY i.parent_institute_id IS NOT NULL, i.id ASC`).bind(rootInstId, rootInstId).all()).results || [])
      : [];
    return jsonRes({ institute, plans, settings, students, teachers, attendance, fees, donations, exams, marks, hifz, payroll, expenses, notices, routines, admissions, homework, boardingRooms, libraryBooks, transportRoutes, staffUsers, staffActivities, staffLeaves, payments, unifiedPayments, trash, addonCatalog, myAddons, effectiveLimits, supportTickets, customForms, formSubmissions, principalHistory, branches });
  }

  // --- v133: TENANT CUSTOM STUDENT DATA / BOARD REG FORMS ---
  if (path === '/api/tenant/custom-forms' && method === 'POST') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Manager access required.' }, 403);
    const cfGate = await checkPlanFeature(db, inst, 'custom_forms', user.role);
    if (!cfGate.ok) return jsonRes({ error: cfGate.error, upgrade_required: true }, 403);
    const b = await request.json();
    const title = String(b.title || '').trim().slice(0, 140);
    if (title.length < 3) return jsonRes({ error: 'Form title is required.' }, 400);
    const desc = String(b.description || '').trim().slice(0, 500);
    const targetCls = String(b.target_class || 'ALL').trim().slice(0, 60);
    const deadline = String(b.deadline || '').trim().slice(0, 20);
    const rawFields = Array.isArray(b.fields) ? b.fields : [];
    if (!rawFields.length) return jsonRes({ error: 'Add at least 1 custom field.' }, 400);
    const cleanFields = rawFields.slice(0, 35).map((f, idx) => ({
      key: String(f.key || ('f_' + (idx + 1))).replace(/[^a-zA-Z0-9_]/g, '_'),
      label: String(f.label || ('Field ' + (idx + 1))).trim().slice(0, 80),
      type: ['text', 'number', 'date', 'select', 'textarea', 'photo'].includes(f.type) ? f.type : 'text',
      options: String(f.options || '').trim().slice(0, 300),
      required: Boolean(f.required)
    }));
    if (b.id) {
      await db.prepare('UPDATE custom_forms SET title=?, description=?, target_class=?, fields_json=?, deadline=? WHERE id=? AND institute_id=?')
        .bind(title, desc, targetCls, JSON.stringify(cleanFields), deadline, Number(b.id), instId).run();
      return jsonRes({ ok: true });
    }
    const fCode = `FRM${Math.floor(10000 + Math.random() * 90000)}`;
    await db.prepare('INSERT INTO custom_forms (institute_id, form_code, title, description, target_class, fields_json, is_active, deadline, created_by) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .bind(instId, fCode, title, desc, targetCls, JSON.stringify(cleanFields), deadline, user.email).run();
    await logAudit(db, user.email, user.role, 'CUSTOM_FORM_CREATED', `${fCode} | ${title} (${cleanFields.length} fields)`, request);
    return jsonRes({ ok: true, form_code: fCode }, 201);
  }

  if (path === '/api/tenant/custom-forms/toggle' && method === 'POST') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Manager access required.' }, 403);
    const b = await request.json();
    const fid = Number(b.id);
    if (b.action === 'delete') {
      if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can delete forms.' }, 403);
      await db.prepare('DELETE FROM custom_form_submissions WHERE form_id = ? AND institute_id = ?').bind(fid, instId).run();
      await db.prepare('DELETE FROM custom_forms WHERE id = ? AND institute_id = ?').bind(fid, instId).run();
    } else {
      await db.prepare('UPDATE custom_forms SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ? AND institute_id = ?').bind(fid, instId).run();
    }
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/custom-forms/submission-action' && method === 'POST') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Manager access required.' }, 403);
    const b = await request.json();
    const sid = Number(b.id);
    if (b.action === 'delete') {
      if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can delete submissions.' }, 403);
      await db.prepare('DELETE FROM custom_form_submissions WHERE id = ? AND institute_id = ?').bind(sid, instId).run();
      return jsonRes({ ok: true });
    }
    const nextSt = ['submitted', 'verified', 'rejected'].includes(b.status) ? b.status : 'verified';
    await db.prepare('UPDATE custom_form_submissions SET status = ?, admin_note = ? WHERE id = ? AND institute_id = ?')
      .bind(nextSt, String(b.admin_note || '').trim().slice(0, 200), sid, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/addons/request' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can request Feature Store add-ons.' }, 403);
    const b = await request.json();
    const addonId = Number(b.addon_id);
    const addon = await db.prepare('SELECT * FROM addon_catalog WHERE id = ? AND is_active = 1').bind(addonId).first();
    if (!addon) return jsonRes({ error: 'Selected add-on is not available.' }, 404);
    const trx = String(b.trx_id || '').trim();
    const methodPay = String(b.payment_method || 'bKash').trim();
    const note = String(b.note || '').trim().slice(0, 200);
    await db.prepare(`INSERT INTO institute_addons (institute_id, addon_id, feature_key, status, fee_paid, payment_method, trx_id, note, starts_at, expires_at) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, '', '')`)
      .bind(instId, addon.id, addon.feature_key, Number(addon.price_bdt || 0), methodPay, trx, note).run();
    await logAudit(db, user.email, user.role, 'ADDON_REQUESTED', `${inst.code} | ${addon.name_en} | ৳${addon.price_bdt} | Trx: ${trx || 'Pending'}`, request);
    if (!isDemoInstituteCode(inst.code)) try { await sendOwnerAlert(db, 'New Feature Store Order', `Institute: ${inst.name_en} (${inst.code})
Add-on: ${addon.name_en} (৳${addon.price_bdt})
Method: ${methodPay} | TrxID: ${trx || 'Not provided'}`); } catch {}
    return jsonRes({ ok: true, message: 'Add-on request submitted! Institute360 Team will verify & unlock it shortly.' }, 201);
  }

  if (path === '/api/tenant/tickets' && method === 'POST') {
    const b = await request.json();
    const subj = String(b.subject || '').trim().slice(0, 140);
    const msg = String(b.message || '').trim().slice(0, 1200);
    const cat = String(b.category || 'General').trim().slice(0, 40);
    if (subj.length < 3 || msg.length < 5) return jsonRes({ error: 'Subject and message are required.' }, 400);
    await db.prepare(`INSERT INTO support_tickets (institute_id, institute_code, institute_name, created_by_email, subject, category, message, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`)
      .bind(instId, inst.code || '', inst.name_en || '', user.email, subj, cat, msg).run();
    await logAudit(db, user.email, user.role, 'SUPPORT_TICKET_CREATED', `${inst.code} | ${subj}`, request);
    if (!isDemoInstituteCode(inst.code)) try { await sendOwnerAlert(db, 'New Support Ticket', `Institute: ${inst.name_en} (${inst.code})
Category: ${cat}
Subject: ${subj}
Message: ${msg.slice(0, 200)}`); } catch {}
    return jsonRes({ ok: true }, 201);
  }

  if (path === '/api/tenant/trash/restore' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can restore records.' }, 403);
    const b = await request.json();
    const tid = Number(b.id);
    const item = await db.prepare('SELECT * FROM trash_bin WHERE id = ? AND institute_id = ?').bind(tid, instId).first();
    if (!item) return jsonRes({ error: 'Trash item not found or expired.' }, 404);
    const tbl = TRASH_TABLE_MAP[item.entity_type];
    if (!tbl) return jsonRes({ error: 'Unsupported entity type.' }, 400);
    const rec = JSON.parse(item.record_json || '{}');
    const savedMarks = Array.isArray(rec._marks) ? rec._marks : [];
    delete rec._marks;
    const cols = Object.keys(rec).filter(k => /^[a-zA-Z0-9_]+$/.test(k));
    if (!cols.length) return jsonRes({ error: 'Empty record payload.' }, 400);
    const placeholders = cols.map(() => '?').join(', ');
    const vals = cols.map(k => rec[k]);
    await db.prepare(`INSERT OR REPLACE INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`).bind(...vals).run();
    if (item.entity_type === 'exams' && savedMarks.length) {
      for (const mk of savedMarks) {
        const mCols = Object.keys(mk).filter(k => /^[a-zA-Z0-9_]+$/.test(k));
        if (mCols.length) {
          await db.prepare(`INSERT OR REPLACE INTO marks (${mCols.join(', ')}) VALUES (${mCols.map(() => '?').join(', ')})`).bind(...mCols.map(k => mk[k])).run();
        }
      }
    }
    await db.prepare('DELETE FROM trash_bin WHERE id = ? AND institute_id = ?').bind(tid, instId).run();
    await logAudit(db, user.email, user.role, 'TRASH_RESTORED', `${item.entity_type} #${item.record_id} (${item.title})`, request);
    return jsonRes({ ok: true, restored: item.title });
  }
  if (path.startsWith('/api/tenant/trash/') && method === 'DELETE') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can purge trash.' }, 403);
    const tid = Number(path.split('/').pop());
    await db.prepare('DELETE FROM trash_bin WHERE id = ? AND institute_id = ?').bind(tid, instId).run();
    await logAudit(db, user.email, user.role, 'TRASH_PURGED', `Trash #${tid} | Reason: ${deleteReasonNote}`, request);
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/fees/bulk-bill' && method === 'POST') {
    const b = await request.json();
    const cls = String(b.class_name || '').trim();
    const feeType = String(b.fee_type || 'exam').trim();
    const monthLabel = String(b.month_label || 'Exam / Monthly Bill').trim();
    const useStudentFee = Boolean(b.use_student_monthly_fee);
    const fixedAmount = Number(b.amount || 0);

    const students = cls && cls !== 'ALL'
      ? (await db.prepare('SELECT id, monthly_fee FROM students WHERE institute_id = ? AND status = "active" AND class_name = ?').bind(instId, cls).all()).results
      : (await db.prepare('SELECT id, monthly_fee FROM students WHERE institute_id = ? AND status = "active"').bind(instId).all()).results;

    let createdCount = 0;
    for (const s of students) {
      const amt = useStudentFee ? Number(s.monthly_fee || fixedAmount || 0) : fixedAmount;
      if (amt <= 0) continue;
      const dup = await db.prepare('SELECT id FROM fees WHERE institute_id = ? AND student_id = ? AND fee_type = ? AND month_label = ?')
        .bind(instId, s.id, feeType, monthLabel).first();
      if (dup) continue;
      const rcp = `BIL-${Date.now().toString().slice(-5)}-${s.id}`;
      await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date, note) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'Unpaid', 'due', ?, 'Auto-generated class bill')`)
        .bind(instId, rcp, s.id, feeType, monthLabel, amt, amt, todayISO()).run();
      createdCount++;
    }
    return jsonRes({ ok: true, created: createdCount });
  }

  if (path === '/api/tenant/fees/pay-all-due' && method === 'POST') {
    const b = await request.json();
    const stuId = Number(b.student_id || 0);
    const payMethod = String(b.method || 'Cash').trim();
    const dues = (await db.prepare('SELECT id, receipt_no, month_label, amount, due_amount FROM fees WHERE institute_id = ? AND student_id = ? AND status IN ("due","unpaid","partial","pending_verify") AND due_amount > 0').bind(instId, stuId).all()).results;
    if (!dues.length) return jsonRes({ error: 'No unpaid/due fees found for this student.' }, 404);
    const totalPaid = dues.reduce((a, x) => a + Number(x.due_amount || 0), 0);
    const months = dues.map(x => x.month_label || 'Fee').join(', ');
    const dt = todayISO();
    for (const df of dues) {
      await db.prepare('UPDATE fees SET paid_amount = amount, due_amount = 0, method = ?, status = "paid", paid_date = ?, note = ? WHERE id = ? AND institute_id = ?')
        .bind(payMethod, dt, `Office Bulk Settlement (${payMethod})`, df.id, instId).run();
    }
    return jsonRes({ ok: true, count: dues.length, total_paid: totalPaid, months, receipt_no: dues[0].receipt_no, paid_date: dt, method: payMethod });
  }

  if (path === '/api/tenant/fees/verify' && method === 'POST') {
    const b = await request.json();
    const fee = await db.prepare('SELECT * FROM fees WHERE id = ? AND institute_id = ?').bind(Number(b.id), instId).first();
    if (!fee) return jsonRes({ error: 'Fee record not found' }, 404);
    if (b.action === 'approve') {
      await db.prepare('UPDATE fees SET paid_amount = amount, due_amount = 0, status = "paid", paid_date = ? WHERE id = ? AND institute_id = ?')
        .bind(todayISO(), fee.id, instId).run();
    } else {
      await db.prepare('UPDATE fees SET status = "rejected" WHERE id = ? AND institute_id = ?').bind(fee.id, instId).run();
    }
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/institute-profile' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    const curInst = await db.prepare('SELECT type, status FROM institutes WHERE id = ?').bind(instId).first();
    const isSubscribed = curInst && curInst.status === 'active' && user.role !== 'superadmin';
    if (isSubscribed && b.type && b.type !== curInst.type) {
      return jsonRes({ error: 'Institute type cannot be changed after subscribing to a package. Please contact Institute360 support.' }, 403);
    }
    const finalType = isSubscribed
      ? curInst.type
      : (['school','college','combined','alia','qawmi','alia_qawmi'].includes(b.type) ? b.type : (curInst?.type || 'school'));
    await db.prepare(`UPDATE institutes SET name_en=?, name_bn=?, type=?, eiin=?, phone=?, address=?, division=?, principal_name=?, principal_title=?, principal_speech=?, fee_payment_info=?, fee_charge_percent=?, fee_payment_mode=?, fee_payment_methods=?, sms_provider=?, sms_api_key=?, sms_sender_id=?, campus_lat=?, campus_lng=?, campus_radius_m=?, logo_data=?, signature_data=? WHERE id=?`)
      .bind(b.name_en, b.name_bn, finalType, b.eiin || '', b.phone || '', b.address || '', b.division || 'Chattogram', b.principal_name || '', b.principal_title || '', b.principal_speech || '', b.fee_payment_info || '', Math.min(25, Math.max(0, Number(b.fee_charge_percent ?? 1.5))), ['manual','gateway','both','offline_only'].includes(b.fee_payment_mode) ? b.fee_payment_mode : 'manual', String(b.fee_payment_methods || 'bKash,Nagad,Rocket,Bank').trim(), b.sms_provider || 'bulksmsbd', b.sms_api_key || '', b.sms_sender_id || '', Number(b.campus_lat || 0), Number(b.campus_lng || 0), Math.max(15, Number(b.campus_radius_m || 50)), String(b.logo_data || '').slice(0, 350000), String(b.signature_data || '').slice(0, 350000), instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/document-signatures' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    const capImg = (v) => {
      const s = String(v || '').trim();
      return s.startsWith('data:image/') ? s.slice(0, 350000) : '';
    };
    const allowedRoles = ['principal', 'exam_controller', 'class_teacher', 'accountant', 'none'];
    const pickRole = (v, def) => allowedRoles.includes(String(v || '')) ? String(v) : def;
    const payload = {
      principal_sig: capImg(b.principal_sig),
      exam_controller_sig: capImg(b.exam_controller_sig),
      exam_controller_title: String(b.exam_controller_title || 'Exam Controller').trim().slice(0, 80),
      class_teacher_sig: capImg(b.class_teacher_sig),
      class_teacher_title: String(b.class_teacher_title || 'Class Teacher').trim().slice(0, 80),
      accountant_sig: capImg(b.accountant_sig),
      accountant_title: String(b.accountant_title || 'Cashier / Accountant').trim().slice(0, 80),
      doc_map: {
        id_card: pickRole(b.doc_map?.id_card, 'principal'),
        admit_left: pickRole(b.doc_map?.admit_left, 'class_teacher'),
        admit_right: pickRole(b.doc_map?.admit_right, 'principal'),
        marksheet_left: pickRole(b.doc_map?.marksheet_left, 'class_teacher'),
        marksheet_center: pickRole(b.doc_map?.marksheet_center, 'exam_controller'),
        marksheet_right: pickRole(b.doc_map?.marksheet_right, 'principal'),
        receipt_left: pickRole(b.doc_map?.receipt_left, 'accountant'),
        receipt_right: pickRole(b.doc_map?.receipt_right, 'principal'),
        donation_right: pickRole(b.doc_map?.donation_right, 'principal')
      }
    };
    await db.prepare('UPDATE institutes SET signature_data = ?, document_signatures = ? WHERE id = ?')
      .bind(payload.principal_sig, JSON.stringify(payload), instId).run();
    await logAudit(db, user.email, user.role, 'DOCUMENT_SIGNATURES_UPDATED', `Updated role-based document signatures for INST #${instId}`, request);
    return jsonRes({ ok: true, document_signatures: payload });
  }

  if (path === '/api/tenant/principal-handover' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    const res = await performPrincipalHandover(db, instId, b, user, request);
    if (res.error) return jsonRes({ error: res.error }, res.status || 400);
    return jsonRes(res);
  }

  // --- v166: MULTI-BRANCH CREATION & 1-CLICK BRANCH SWITCHER ---
  if (path === '/api/tenant/branches' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const homeCheckId = Number(user.home_institute_id || user.institute_id);
    const homeCheck = await db.prepare('SELECT id, parent_institute_id FROM institutes WHERE id = ?').bind(homeCheckId).first();
    if (user.role === 'admin' && homeCheck?.parent_institute_id) {
      return jsonRes({ error: 'Only the Main Campus Admin can create new branches.' }, 403);
    }
    const b = await request.json();
    const rootInstId = Number(inst.parent_institute_id || inst.id);
    const rootInst = await db.prepare('SELECT * FROM institutes WHERE id = ?').bind(rootInstId).first();
    if (!rootInst) return jsonRes({ error: 'Main institute not found.' }, 404);
    const curPlan = await db.prepare('SELECT code FROM plans WHERE id = ?').bind(rootInst.plan_id || 1).first();
    const pCode = String(curPlan?.code || '').toLowerCase();
    const activeAddons = await getActiveInstituteAddons(db, rootInstId);
    const hasBranchAddon = activeAddons.some(a => a.feature_key === 'multi_branch');
    if (user.role !== 'superadmin' && pCode !== 'enterprise' && !hasBranchAddon && rootInst.status !== 'trial') {
      return jsonRes({ error: 'Multi-Branch Management requires the Unlimited Pro plan or the Multi-Branch add-on from Feature Store.', upgrade_required: true }, 403);
    }
    const branchName = String(b.branch_name || '').trim().slice(0, 100);
    if (branchName.length < 2) return jsonRes({ error: 'Branch name is required (e.g. Uttara Branch).' }, 400);
    const existingBranches = Number((await db.prepare('SELECT COUNT(*) as c FROM institutes WHERE parent_institute_id = ?').bind(rootInstId).first())?.c || 0);
    const extraBranchPacks = activeAddons.filter(a => a.feature_key === 'multi_branch').length;
    const maxBranches = pCode === 'enterprise' ? Math.min(20, 3 + extraBranchPacks * 3) : (hasBranchAddon ? extraBranchPacks * 3 : 1);
    if (user.role !== 'superadmin' && existingBranches >= maxBranches) {
      return jsonRes({ error: `Additional branch limit (${maxBranches} extra branches beyond Main Campus) reached for your current plan. Upgrade to Unlimited Pro or add the Multi-Branch add-on to expand.`, upgrade_required: true }, 403);
    }
    const rawSlug = String(b.branch_slug || b.branch_name || '').trim();
    const cleanSlug = rawSlug.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 22);
    let candidateCode = `${rootInst.code}-${cleanSlug || ('B' + (Number(existingBranches) + 2))}`;
    let dupIdx = 2;
    while (await db.prepare('SELECT id FROM institutes WHERE upper(code) = ?').bind(candidateCode.toUpperCase()).first()) {
      candidateCode = `${rootInst.code}-${cleanSlug || 'B'}-${dupIdx}`;
      dupIdx++;
    }
    const branchCode = candidateCode;
    const nameEn = String(b.name_en || `${rootInst.name_en} — ${branchName}`).trim().slice(0, 140);
    const nameBn = String(b.name_bn || (rootInst.name_bn ? `${rootInst.name_bn} — ${branchName}` : nameEn)).trim().slice(0, 140);
    const brEmail = String(b.branch_admin_email || '').trim().toLowerCase().slice(0, 120);
    const brPass = String(b.branch_admin_password || '').trim();
    if (brEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brEmail)) return jsonRes({ error: 'Invalid branch admin email.' }, 400);
      if (brPass.length < 6) return jsonRes({ error: 'Branch admin password must be at least 6 characters.' }, 400);
      const dupU = await db.prepare('SELECT id FROM users WHERE lower(email) = ?').bind(brEmail).first();
      if (dupU) return jsonRes({ error: 'This email is already registered.' }, 409);
    }
    const validBranchTypes = ['school', 'college', 'combined', 'alia', 'qawmi', 'alia_qawmi'];
    const branchType = validBranchTypes.includes(String(b.type || '')) ? String(b.type) : rootInst.type;
    const brIns = await db.prepare(`INSERT INTO institutes (code, name_en, name_bn, branch_name, parent_institute_id, type, eiin, phone, email, address, division, logo_data, signature_data, document_signatures, fee_payment_info, fee_payment_methods, fee_payment_mode, fee_charge_percent, sms_provider, sms_sender_id, principal_name, principal_title, plan_id, billing_cycle, status, subscription_start, subscription_end, api_key, allowed_domains, integration_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '*', ?)`)
      .bind(branchCode, nameEn, nameBn, branchName, rootInstId, branchType, rootInst.eiin || '', String(b.phone || rootInst.phone || '').trim().slice(0, 30), brEmail || rootInst.email || '', String(b.address || rootInst.address || '').trim().slice(0, 240), rootInst.division || 'Chattogram', rootInst.logo_data || '', rootInst.signature_data || '', rootInst.document_signatures || '{}', rootInst.fee_payment_info || '', rootInst.fee_payment_methods || 'bKash,Nagad,Rocket,Bank', rootInst.fee_payment_mode || 'manual', Number(rootInst.fee_charge_percent ?? 1.5), rootInst.sms_provider || 'bulksmsbd', rootInst.sms_sender_id || '', String(b.principal_name || rootInst.principal_name || '').trim().slice(0, 100), String(b.principal_title || rootInst.principal_title || 'Branch In-Charge').trim().slice(0, 80), rootInst.plan_id, rootInst.billing_cycle, rootInst.status, rootInst.subscription_start, rootInst.subscription_end, genApiKey(), rootInst.integration_enabled).run();
    const newBranchId = brIns.meta?.last_row_id;
    if (brEmail && newBranchId) {
      const ph = await hashPassword(brPass);
      await db.prepare("INSERT INTO users (institute_id, role, name, email, phone, password_hash, status, login_approved) VALUES (?, 'admin', ?, ?, ?, ?, 'active', 1)")
        .bind(newBranchId, String(b.principal_name || branchName).trim(), brEmail, String(b.phone || '').trim(), ph).run();
    }
    await logAudit(db, user.email, user.role, 'BRANCH_CREATED', `Parent INST #${rootInstId} created Branch #${newBranchId} (${branchCode} — ${branchName})`, request);
    return jsonRes({ ok: true, branch_id: newBranchId, branch_code: branchCode });
  }

  if (path === '/api/tenant/switch-branch' && method === 'POST') {
    if (user.role !== 'admin') return jsonRes({ error: 'Institute Admin access required.' }, 403);
    const b = await request.json();
    const targetId = Number(b.target_institute_id);
    if (!targetId) return jsonRes({ error: 'Target branch ID required.' }, 400);
    const homeId = Number(user.home_institute_id || user.institute_id);
    const homeInst = await db.prepare('SELECT id, parent_institute_id FROM institutes WHERE id = ?').bind(homeId).first();
    if (!homeInst || homeInst.parent_institute_id) {
      return jsonRes({ error: 'Only the Main Campus Admin can switch between branches.' }, 403);
    }
    const targetInst = await db.prepare('SELECT id, code, name_en, name_bn, branch_name, type, status FROM institutes WHERE id = ? AND (id = ? OR parent_institute_id = ?)').bind(targetId, homeInst.id, homeInst.id).first();
    if (!targetInst) return jsonRes({ error: 'You do not have access to switch to this branch.' }, 403);
    if (targetInst.status === 'suspended') return jsonRes({ error: 'This branch is currently suspended.' }, 403);
    const isHttps = url.protocol === 'https:';
    const newTok = await signToken({ uid: user.id, role: user.role, email: user.email, institute_id: homeInst.id, active_inst_id: targetInst.id }, env.JWT_SECRET);
    const newCsrf = crypto.randomUUID().replace(/-/g, '');
    await logAudit(db, user.email, user.role, 'BRANCH_SWITCHED', `Switched to INST #${targetInst.id} (${targetInst.code})`, request);
    return jsonRes({ ok: true, csrf_token: newCsrf, institute: targetInst }, 200, makeSessionCookies(newTok, newCsrf, isHttps));
  }

  if (path === '/api/tenant/integration-settings' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const intGate = await checkPlanFeature(db, inst, 'integration', user.role);
    if (!intGate.ok) return jsonRes({ error: intGate.error, upgrade_required: true }, 403);
    const b = await request.json();
    await db.prepare(`UPDATE institutes SET allowed_domains=?, custom_domain=? WHERE id=?`)
      .bind(String(b.allowed_domains || '*').trim(), String(b.custom_domain || '').trim(), instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/admissions/action' && method === 'POST') {
    const b = await request.json();
    const adm = await db.prepare('SELECT * FROM online_admissions WHERE id = ? AND institute_id = ?').bind(Number(b.id), instId).first();
    if (!adm) return jsonRes({ error: 'Application not found' }, 404);
    if (b.action === 'approve') {
      if (user.role !== 'superadmin') {
        const lim = await getEffectiveLimits(db, inst);
        if (lim.org_students >= lim.max_students) {
          return jsonRes({ error: `Shared organization student limit (${lim.max_students} across all branches) reached for ${lim.plan.name_en} plan. Upgrade your plan or unlock an Extra Student Quota add-on in Feature Store.`, upgrade_required: true }, 403);
        }
      }
      const uid = `STD-${todayISO().slice(0, 4)}-${Math.floor(1000 + Math.random() * 9000)}`;
      const existingRolls = (await db.prepare('SELECT roll_no FROM students WHERE institute_id = ? AND class_name = ?').bind(instId, adm.class_name).all()).results;
      let maxRoll = 0;
      for (const er of existingRolls) {
        const n = parseInt(String(er.roll_no || '0').replace(/[^0-9]/g, ''), 10);
        if (Number.isFinite(n) && n > maxRoll) maxRoll = n;
      }
      const nextRoll = padRoll(maxRoll + 1);
      const stuIns = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, mother_name, guardian_phone, class_name, section, study_group, shift_name, roll_no, gender, dob, blood_group, boarding_type, address, photo_data, admission_date, monthly_fee, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'A', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1000, 'active')`)
        .bind(instId, uid, adm.applicant_name, adm.father_name || '', adm.mother_name || '', adm.guardian_phone, adm.class_name, adm.study_group || 'General', adm.shift_name || 'Morning', nextRoll, adm.gender || 'Male', adm.dob || '', adm.blood_group || '', adm.boarding_type || 'day', adm.address || '', adm.photo_data || '', todayISO()).run();
      const newStuId = stuIns.meta?.last_row_id;
      let admReceiptNo = '';
      const feeAmt = Math.max(0, Number(adm.admission_fee_amount || 0));
      const feeTrx = String(adm.admission_fee_trx || '').trim();
      if (newStuId && (feeTrx || feeAmt > 0)) {
        admReceiptNo = `ADM-RCP-${instId}-${adm.id}`;
        const finalAmt = feeAmt > 0 ? feeAmt : 500;
        const feeMethod = String(adm.admission_fee_method || 'bKash').trim() || 'bKash';
        const feeNote = feeTrx ? `Online Admission Form Fee | TrxID: ${feeTrx}` : 'Online Admission Form Fee';
        await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date, note) VALUES (?, ?, ?, 'Admission Fee', ?, ?, ?, 0, ?, 'paid', ?, ?)`)
          .bind(instId, admReceiptNo, newStuId, `Admission ${new Date().getFullYear()}`, finalAmt, finalAmt, feeMethod, todayISO(), feeNote).run();
      }
      await db.prepare('UPDATE online_admissions SET status = "approved" WHERE id = ?').bind(adm.id).run();
      return jsonRes({ ok: true, approved_student: { student_uid: uid, roll_no: nextRoll, name: adm.applicant_name, class_name: adm.class_name, guardian_phone: adm.guardian_phone, admission_receipt_no: admReceiptNo } });
    } else if (b.action === 'reject') {
      await db.prepare('UPDATE online_admissions SET status = "rejected" WHERE id = ?').bind(adm.id).run();
    } else if (b.action === 'delete') {
      if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can delete records.' }, 403);
      let delReason = String(b.reason || request.headers.get('X-Delete-Reason') || '').trim();
      try { delReason = decodeURIComponent(delReason); } catch {}
      if (delReason.length < 3) return jsonRes({ error: 'Delete reason/note (min 3 characters) is required.' }, 400);
      await softDeleteToTrash('admissions', adm.id, adm.applicant_name, delReason);
      await db.prepare('DELETE FROM online_admissions WHERE id = ? AND institute_id = ?').bind(adm.id, instId).run();
      await logAudit(db, user.email, user.role, 'ADMISSION_DELETED', `Admission #${adm.id} | Reason: ${delReason.slice(0, 300)}`, request);
    }
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/subscription-pay' && method === 'POST') {
    const b = await request.json();
    const trx = String(b.trx_id || '').trim();
    if (!trx) return jsonRes({ error: 'Transaction ID is required.' }, 400);
    if (await isDuplicateTrxId(db, trx)) return jsonRes({ error: 'This Transaction ID has already been used.' }, 409);
    const plan = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(Number(b.plan_id)).first();
    if (!plan) return jsonRes({ error: 'Plan not found.' }, 404);
    const cycle = b.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    let baseAmt = cycle === 'yearly' ? Number(plan.price_yearly) : Number(plan.price_monthly);
    let noteStr = String(b.note || '');
    if (b.upgrade_mode === 'prorated' && inst && inst.status === 'active' && inst.subscription_end && inst.subscription_end > todayISO()) {
      const curPlan = await getInstitutePlan(db, inst);
      const curPrice = (inst.billing_cycle === 'yearly') ? Number(curPlan.price_yearly || 0) : Number(curPlan.price_monthly || 0);
      const curDays = (inst.billing_cycle === 'yearly') ? 365 : 30;
      const newDays = cycle === 'yearly' ? 365 : 30;
      const remDays = Math.max(1, Math.ceil((new Date(inst.subscription_end) - new Date(todayISO())) / 86400000));
      const diff = Math.round(((baseAmt / newDays) - (curPrice / curDays)) * remDays);
      if (diff > 0 && Number(plan.id) !== Number(curPlan.id)) {
        baseAmt = Math.max(100, diff);
        noteStr = `[PRORATED ${remDays}d] ` + noteStr;
      }
    }
    const pct = await getOnlineChargePct(db);
    const calc = calcOnlinePayment(baseAmt, pct);
    const pRef = `PAY-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    await db.prepare(`INSERT INTO payments (payment_ref, institute_id, user_id, payment_category, plan_id, billing_cycle, base_amount, charge_percent, charge_amount, total_amount, method, trx_id, sender_phone, status, note) VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'under_review', ?)`)
      .bind(pRef, instId, user.id, plan.id, cycle, calc.base_amount, calc.charge_percent, calc.charge_amount, calc.total_amount, String(b.method || 'bKash'), trx, String(b.sender_phone || ''), noteStr).run();
    await db.prepare(`INSERT INTO subscription_payments (institute_id, plan_id, billing_cycle, amount, method, trx_id, sender_phone, note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'under_review')`)
      .bind(instId, plan.id, cycle, calc.total_amount, String(b.method || 'bKash'), trx, String(b.sender_phone || ''), `${noteStr}Base ৳${calc.base_amount} + ${calc.charge_percent}% (৳${calc.charge_amount}) = ৳${calc.total_amount}`).run();
    await logAudit(db, user.email, user.role, 'SUBSCRIPTION_PAYMENT_SUBMITTED', `${pRef} | TrxID: ${trx} | ৳${calc.total_amount}`, request);
    if (!isDemoInstituteCode(inst.code)) await sendOwnerAlert(db, 'New Subscription Payment', `Ref: ${pRef}\nAmount: ৳${calc.total_amount} (${String(b.method || 'bKash')})\nTrxID: ${trx}\nBy: ${user.email}`);
    return jsonRes({ ok: true, payment_ref: pRef, ...calc });
  }

  // Standard Tenant CRUD
  if (path === '/api/tenant/students' && method === 'POST') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    const waiverType = ['none','full_free','half_free','custom'].includes(String(b.fee_waiver_type || 'none')) ? String(b.fee_waiver_type || 'none') : 'none';
    const waiverPct = waiverType === 'full_free' ? 100 : (waiverType === 'half_free' ? 50 : (waiverType === 'custom' ? Math.min(100, Math.max(0, Math.round(Number(b.fee_waiver_percent || 0)))) : 0));
    const waiverNote = String(b.fee_waiver_note || '').trim().slice(0, 120);
    if (b.id) {
      await db.prepare(`UPDATE students SET name=?, father_name=?, mother_name=?, phone=?, guardian_phone=?, class_name=?, section=?, study_group=?, shift_name=?, roll_no=?, gender=?, dob=?, blood_group=?, address=?, monthly_fee=?, fee_waiver_type=?, fee_waiver_percent=?, fee_waiver_note=?, boarding_type=?, status=?, photo_data=? WHERE id=? AND institute_id=?`)
        .bind(String(b.name || '').trim().slice(0, 120), String(b.father_name || '').trim().slice(0, 120), String(b.mother_name || '').trim().slice(0, 120), String(b.phone || '').trim().slice(0, 30), String(b.guardian_phone || '').trim().slice(0, 30), String(b.class_name || '').trim().slice(0, 60), String(b.section || 'A').trim().slice(0, 20), String(b.study_group || 'General').trim().slice(0, 40), String(b.shift_name || 'Morning').trim().slice(0, 30), padRoll(b.roll_no), String(b.gender || 'Male').slice(0, 20), String(b.dob || '').slice(0, 20), String(b.blood_group || '').slice(0, 10), String(b.address || '').trim().slice(0, 300), Number(b.monthly_fee || 0), waiverType, waiverPct, waiverNote, String(b.boarding_type || 'day').slice(0, 20), String(b.status || 'active').slice(0, 20), String(b.photo_data || '').slice(0, 350000), Number(b.id), instId).run();
      return jsonRes({ ok: true });
    }
    if (user.role !== 'superadmin') {
      const lim = await getEffectiveLimits(db, inst);
      if (lim.org_students >= lim.max_students) {
        return jsonRes({ error: `Shared organization student limit (${lim.max_students} across all branches) reached for ${lim.plan.name_en} plan. Upgrade your plan or unlock an Extra Student Quota add-on in Feature Store.`, upgrade_required: true }, 403);
      }
    }
    const uid = b.student_uid || `STD-${todayISO().slice(0, 4)}-${Math.floor(1000 + Math.random() * 9000)}`;
    await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, mother_name, phone, guardian_phone, class_name, section, study_group, shift_name, roll_no, gender, dob, blood_group, address, admission_date, monthly_fee, fee_waiver_type, fee_waiver_percent, fee_waiver_note, boarding_type, status, photo_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`)
      .bind(instId, uid, String(b.name || '').trim().slice(0, 120), String(b.father_name || '').trim().slice(0, 120), String(b.mother_name || '').trim().slice(0, 120), String(b.phone || '').trim().slice(0, 30), String(b.guardian_phone || '').trim().slice(0, 30), String(b.class_name || '').trim().slice(0, 60), String(b.section || 'A').trim().slice(0, 20), String(b.study_group || 'General').trim().slice(0, 40), String(b.shift_name || 'Morning').trim().slice(0, 30), padRoll(b.roll_no), String(b.gender || 'Male').slice(0, 20), String(b.dob || '').slice(0, 20), String(b.blood_group || '').slice(0, 10), String(b.address || '').trim().slice(0, 300), String(b.admission_date || todayISO()).slice(0, 20), Number(b.monthly_fee || 0), waiverType, waiverPct, waiverNote, String(b.boarding_type || 'day').slice(0, 20), String(b.photo_data || '').slice(0, 350000)).run();
    return jsonRes({ ok: true, student_uid: uid });
  }
  if (path.startsWith('/api/tenant/students/') && method === 'DELETE') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('students', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM students WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/teachers' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    if (b.id) {
      await db.prepare(`UPDATE teachers SET name=?, designation=?, subject=?, phone=?, email=?, qualification=?, joining_date=?, basic_salary=?, status=?, photo_data=? WHERE id=? AND institute_id=?`)
        .bind(b.name, b.designation || '', b.subject || '', b.phone || '', b.email || '', b.qualification || '', b.joining_date || '', Number(b.basic_salary || 0), b.status || 'active', String(b.photo_data || '').slice(0, 350000), Number(b.id), instId).run();
      return jsonRes({ ok: true });
    }
    if (user.role !== 'superadmin') {
      const lim = await getEffectiveLimits(db, inst);
      if (lim.org_teachers >= lim.max_teachers) {
        return jsonRes({ error: `Shared organization teacher limit (${lim.max_teachers} across all branches) reached for ${lim.plan.name_en} plan. Upgrade your plan or unlock an Extra Teacher Quota add-on in Feature Store.`, upgrade_required: true }, 403);
      }
    }
    const code = b.emp_code || `EMP-${Math.floor(100 + Math.random() * 900)}`;
    await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, email, qualification, joining_date, basic_salary, photo_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, code, b.name, b.designation || 'Teacher', b.subject || '', b.phone || '', b.email || '', b.qualification || '', b.joining_date || todayISO(), Number(b.basic_salary || 0), String(b.photo_data || '').slice(0, 350000)).run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/teachers/') && method === 'DELETE') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('teachers', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM teachers WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/staff-self-checkin' && method === 'POST') {
    const b = await request.json();
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    const selfie = String(b.selfie_data || '').trim();
    if (selfie.length > 350000 || !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(selfie)) {
      return jsonRes({ error: 'A valid JPEG or PNG camera selfie (maximum 250 KB) is required.' }, 400);
    }
    let distText = 'GPS Recorded';
    if (inst && Number(inst.campus_lat) && Number(inst.campus_lng)) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
        return jsonRes({ error: 'GPS location permission is required to verify you are inside campus.' }, 400);
      }
      const toRad = d => (d * Math.PI) / 180;
      const R = 6371000;
      const dLat = toRad(lat - Number(inst.campus_lat));
      const dLng = toRad(lng - Number(inst.campus_lng));
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(Number(inst.campus_lat))) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) ** 2;
      const distM = Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
      const maxR = Math.max(15, Number(inst.campus_radius_m || 50));
      if (distM > maxR) {
        return jsonRes({ error: `Campus GPS check failed: You are ${distM}m away from campus (allowed limit: ${maxR}m).` }, 403);
      }
      distText = `GPS Verified (${distM}m)`;
    }
    const attDate = todayISO();
    const matchedTeacher = await db.prepare('SELECT id FROM teachers WHERE institute_id = ? AND (lower(email) = lower(?) OR phone = ?)').bind(instId, user.email || '', user.phone || '').first();
    const targetId = matchedTeacher ? matchedTeacher.id : user.id;
    const already = await db.prepare('SELECT id FROM attendance WHERE institute_id = ? AND target_type = "teacher" AND target_id = ? AND att_date = ?').bind(instId, targetId, attDate).first();
    if (already) {
      return jsonRes({ error: 'Attendance already checked in today (Duplicate Lock active).' }, 409);
    }
    const bdTime = new Date(Date.now() + 6 * 3600000).toISOString().slice(11, 16);
    const note = `${user.name} (${user.role}) | ${distText} | ${bdTime} BD | SELFIE:${selfie.slice(0, 45000)}`;
    await db.prepare('INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, "teacher", ?, ?, ?, "present", ?)')
      .bind(instId, targetId, user.role || 'staff', attDate, note).run();
    return jsonRes({ ok: true, message: `Check-in verified! ${distText} at ${bdTime}`, distance: distText });
  }

  if (path === '/api/tenant/attendance/face-checkin' && method === 'POST') {
    const b = await request.json();
    const targetType = b.target_type === 'teacher' ? 'teacher' : 'student';
    const targetId = Number(b.target_id || 0);
    const attDate = String(b.att_date || todayISO()).trim();
    const score = Math.min(100, Math.max(0, Math.round(Number(b.match_score || 0))));
    const clsName = String(b.class_name || '').trim();
    if (!targetId) return jsonRes({ error: 'Valid student or teacher ID is required.' }, 400);
    const existing = await db.prepare('SELECT id FROM attendance WHERE institute_id = ? AND target_type = ? AND target_id = ? AND att_date = ?')
      .bind(instId, targetType, targetId, attDate).first();
    if (existing) {
      return jsonRes({ ok: true, already_marked: true, message: 'Already marked present today.' });
    }
    const note = `2D Face-Unlock Verified (${score}% match)`;
    await db.prepare('INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(instId, targetType, targetId, clsName, attDate, 'present', note).run();
    await logAudit(db, user.email, user.role, 'FACE_UNLOCK_ATTENDANCE', `${targetType} #${targetId} | ${attDate} | Match ${score}%`, request);
    return jsonRes({ ok: true, already_marked: false, match_score: score });
  }
  if (path === '/api/tenant/attendance/kiosk-checkin' && method === 'POST') {
    const b = await request.json();
    const raw = String(b.code || '').trim();
    const clean = raw.includes('|') ? raw.split('|').pop().trim() : raw;
    const attDate = String(b.att_date || todayISO()).trim();
    const mode = String(b.mode || 'kiosk').trim().toUpperCase();
    if (!clean) return jsonRes({ error: 'ID / QR / RFID code required.' }, 400);
    let targetType = 'student', person = await db.prepare('SELECT id, name, student_uid as code, class_name as sub, photo_data FROM students WHERE institute_id = ? AND (upper(student_uid) = upper(?) OR upper(roll_no) = upper(?)) LIMIT 1').bind(instId, clean, clean).first();
    if (!person) {
      person = await db.prepare('SELECT id, name, emp_code as code, designation as sub, photo_data FROM teachers WHERE institute_id = ? AND upper(emp_code) = upper(?) LIMIT 1').bind(instId, clean).first();
      if (person) targetType = 'teacher';
    }
    if (!person) return jsonRes({ error: `ID not found: ${clean}` }, 404);
    const existing = await db.prepare('SELECT id FROM attendance WHERE institute_id = ? AND target_type = ? AND target_id = ? AND att_date = ?').bind(instId, targetType, person.id, attDate).first();
    if (existing) {
      return jsonRes({ ok: true, already_marked: true, target_type: targetType, target_id: person.id, name: person.name, code: person.code, sub: person.sub, photo_data: person.photo_data || '' });
    }
    await db.prepare('INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(instId, targetType, person.id, person.sub || '', attDate, 'present', `Gate Kiosk (${mode})`).run();
    return jsonRes({ ok: true, already_marked: false, target_type: targetType, target_id: person.id, name: person.name, code: person.code, sub: person.sub, photo_data: person.photo_data || '' });
  }
  if (path === '/api/tenant/face-enroll' && method === 'POST') {
    if (!['admin', 'manager', 'teacher', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Staff access required.' }, 403);
    const b = await request.json();
    const targetType = b.target_type === 'teacher' ? 'teacher' : 'student';
    const targetId = Number(b.target_id || 0);
    const photo = String(b.photo_data || '').trim();
    if (!targetId || !/^data:image\/(jpeg|png|webp);base64,/.test(photo) || photo.length > 350000) {
      return jsonRes({ error: 'Valid live face snapshot (under 250 KB) required.' }, 400);
    }
    const tbl = targetType === 'teacher' ? 'teachers' : 'students';
    await db.prepare(`UPDATE ${tbl} SET photo_data = ? WHERE id = ? AND institute_id = ?`).bind(photo, targetId, instId).run();
    return jsonRes({ ok: true });
  }
  if (path === '/api/tenant/attendance/bulk' && method === 'POST') {
    const b = await request.json();
    const attDate = b.att_date || todayISO();
    const targetType = b.target_type || 'student';
    for (const rec of (b.records || [])) {
      await db.prepare('DELETE FROM attendance WHERE institute_id = ? AND target_type = ? AND target_id = ? AND att_date = ?').bind(instId, targetType, Number(rec.target_id), attDate).run();
      await db.prepare('INSERT INTO attendance (institute_id, target_type, target_id, class_name, att_date, status, note) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(instId, targetType, Number(rec.target_id), rec.class_name || '', attDate, rec.status || 'present', rec.note || '').run();
    }
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/fees' && method === 'POST') {
    if (!['admin', 'accountant', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const b = await request.json();
    const stuOwn = await db.prepare('SELECT id FROM students WHERE id = ? AND institute_id = ?').bind(Number(b.student_id), instId).first();
    if (!stuOwn) return jsonRes({ error: 'Student not found in your institute.' }, 404);
    const amount = Number(b.amount || 0);
    const paid = Number(b.paid_amount ?? amount);
    const due = Math.max(0, amount - paid);
    const status = due === 0 ? 'paid' : paid > 0 ? 'partial' : 'due';
    const rcp = b.receipt_no || `RCP-${Date.now().toString().slice(-6)}`;
    await db.prepare(`INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, rcp, Number(b.student_id), b.fee_type || 'tuition', b.month_label || '', amount, paid, due, b.method || 'Cash', status, b.paid_date || todayISO(), b.note || '').run();
    return jsonRes({ ok: true, receipt_no: rcp });
  }
  if (path === '/api/tenant/fees/generate-monthly' && method === 'POST') {
    if (!['admin', 'accountant', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Accountant access required.' }, 403);
    const b = await request.json();
    const monthLabel = String(b.month_label || '').trim().slice(0, 60);
    if (!monthLabel) return jsonRes({ error: 'Month label is required (e.g. November 2026).' }, 400);
    const className = String(b.class_name || '').trim();
    const feeType = String(b.fee_type || 'tuition').trim().slice(0, 40);
    const stuSql = className
      ? "SELECT id, name, monthly_fee, fee_waiver_type, fee_waiver_percent FROM students WHERE institute_id = ? AND status = 'active' AND class_name = ?"
      : "SELECT id, name, monthly_fee, fee_waiver_type, fee_waiver_percent FROM students WHERE institute_id = ? AND status = 'active'";
    const stuRows = (className
      ? await db.prepare(stuSql).bind(instId, className).all()
      : await db.prepare(stuSql).bind(instId).all()).results || [];
    const existingRows = (await db.prepare('SELECT student_id FROM fees WHERE institute_id = ? AND lower(month_label) = lower(?) AND lower(fee_type) = lower(?)')
      .bind(instId, monthLabel, feeType).all()).results || [];
    const existingSet = new Set(existingRows.map(r => Number(r.student_id)));
    const ymTag = todayISO().replace(/-/g, '').slice(0, 6);
    let created = 0, skipped_free = 0, skipped_existing = 0;
    for (const s of stuRows) {
      if (existingSet.has(Number(s.id))) { skipped_existing++; continue; }
      const wt = String(s.fee_waiver_type || 'none');
      const pct = wt === 'full_free' ? 100 : (wt === 'half_free' ? 50 : (wt === 'custom' ? Math.min(100, Math.max(0, Number(s.fee_waiver_percent || 0))) : 0));
      const effFee = Math.max(0, Math.round(Number(s.monthly_fee || 0) * (100 - pct) / 100));
      if (effFee <= 0) { skipped_free++; continue; }
      const rcp = `RCP-${ymTag}-${s.id}-${Math.floor(100 + Math.random() * 900)}`;
      await db.prepare("INSERT INTO fees (institute_id, receipt_no, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, status, paid_date, note) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'Unpaid', 'unpaid', '', ?)")
        .bind(instId, rcp, s.id, feeType, monthLabel, effFee, effFee, pct > 0 ? `Auto-generated (${pct}% waiver applied)` : 'Auto-generated monthly bill').run();
      created++;
    }
    await logAudit(db, user.email, user.role, 'BULK_MONTHLY_FEES_GENERATED', `Month: ${monthLabel} | Class: ${className || 'ALL'} | Created: ${created}, Free Skipped: ${skipped_free}, Existing Skipped: ${skipped_existing}`, request);
    return jsonRes({ ok: true, created, skipped_free, skipped_existing });
  }

  if (path.startsWith('/api/tenant/fees/') && method === 'DELETE') {
    if (!['admin', 'accountant', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('fees', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM fees WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/donations' && method === 'POST') {
    if (!['admin', 'accountant', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const b = await request.json();
    const rcp = `DON-${Date.now().toString().slice(-6)}`;
    await db.prepare(`INSERT INTO donations (institute_id, receipt_no, donor_name, donor_phone, fund_type, amount, method, donation_date, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, rcp, b.donor_name, b.donor_phone || '', b.fund_type || 'lillah', Number(b.amount || 0), b.method || 'Cash', b.donation_date || todayISO(), b.note || '').run();
    return jsonRes({ ok: true, receipt_no: rcp });
  }
  if (path.startsWith('/api/tenant/donations/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('donations', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM donations WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/exams' && method === 'POST') {
    const b = await request.json();
    await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, term, academic_year, class_name, start_date) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, b.title_en, b.title_bn || b.title_en, b.term || 'Final', b.academic_year || '2026', b.class_name, b.start_date || todayISO()).run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/exams/') && method === 'DELETE') {
    const id = Number(path.split('/').pop());
    await softDeleteToTrash('exams', id, '', deleteReasonNote);
    await db.prepare('DELETE FROM exams WHERE id = ? AND institute_id = ?').bind(id, instId).run();
    await db.prepare('DELETE FROM marks WHERE exam_id = ? AND institute_id = ?').bind(id, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/marks/bulk' && method === 'POST') {
    const b = await request.json();
    const examId = Number(b.exam_id);
    for (const e of (b.entries || [])) {
      const { grade, gpa } = calcGrade(e.obtained_marks, e.full_marks || 100);
      await db.prepare('DELETE FROM marks WHERE institute_id = ? AND exam_id = ? AND student_id = ? AND subject = ?').bind(instId, examId, Number(e.student_id), e.subject).run();
      const isOpt = (e.is_optional === true || e.is_optional === '1' || e.is_optional === 1 || e.is_optional === 'true') ? 1 : 0;
      await db.prepare('INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa, is_optional) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(instId, examId, Number(e.student_id), e.subject, Number(e.full_marks || 100), Number(e.obtained_marks || 0), grade, gpa, isOpt).run();
    }
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/hifz' && method === 'POST') {
    const b = await request.json();
    const stuOwn = await db.prepare('SELECT id FROM students WHERE id = ? AND institute_id = ?').bind(Number(b.student_id), instId).first();
    if (!stuOwn) return jsonRes({ error: 'Student not found in your institute.' }, 404);
    await db.prepare(`INSERT INTO hifz_progress (institute_id, student_id, record_date, current_para, sabak, sabki, amokhta, quality, teacher_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, Number(b.student_id), b.record_date || todayISO(), Number(b.current_para || 1), b.sabak || '', b.sabki || '', b.amokhta || '', b.quality || 'excellent', b.teacher_note || '').run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/hifz/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('hifz', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM hifz_progress WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/payroll' && method === 'POST') {
    if (!['admin', 'accountant', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const pg = await checkPlanFeature(db, inst, 'payroll', user.role);
    if (!pg.ok) return jsonRes({ error: pg.error, upgrade_required: true }, 403);
    const b = await request.json();
    const basic = Number(b.basic_salary || 0), bonus = Number(b.bonus || 0), ded = Number(b.deduction || 0);
    await db.prepare(`INSERT INTO payroll (institute_id, teacher_id, month_label, basic_salary, bonus, deduction, net_salary, status, paid_date, method, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, Number(b.teacher_id), b.month_label || 'November 2026', basic, bonus, ded, Math.max(0, basic + bonus - ded), b.status || 'paid', b.paid_date || todayISO(), String(b.method || 'Cash').trim(), String(b.note || '').trim()).run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/payroll/') && method === 'DELETE') {
    if (!['admin', 'accountant', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('payroll', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM payroll WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/expenses' && method === 'POST') {
    if (!['admin', 'accountant', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const eg = await checkPlanFeature(db, inst, 'payroll', user.role);
    if (!eg.ok) return jsonRes({ error: eg.error, upgrade_required: true }, 403);
    const b = await request.json();
    await db.prepare(`INSERT INTO expenses (institute_id, category, title, amount, expense_date, method, note) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, b.category || 'General', b.title, Number(b.amount || 0), b.expense_date || todayISO(), b.method || 'Cash', b.note || '').run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/expenses/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('expenses', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM expenses WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/notices' && method === 'POST') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Manager access required to publish notices.' }, 403);
    const b = await request.json();
    await db.prepare(`INSERT INTO notices (institute_id, title, body, audience, notice_date, is_pinned) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(instId, b.title, b.body, b.audience || 'all', b.notice_date || todayISO(), b.is_pinned ? 1 : 0).run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/notices/') && method === 'DELETE') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Manager access required to delete notices.' }, 403);
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('notices', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM notices WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/routines' && method === 'POST') {
    const b = await request.json();
    await db.prepare(`INSERT INTO routines (institute_id, class_name, day_name, period_no, time_slot, subject, teacher_name, room_no, shift_name, section) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, b.class_name, b.day_name, Number(b.period_no || 1), b.time_slot, b.subject, b.teacher_name || '', b.room_no || '', b.shift_name || 'Morning', b.section || 'A').run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/routines/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('routines', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM routines WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  // --- v18: STAFF LOGIN ACCOUNTS (Teacher / Accountant) ---
  // --- v27: STAFF LEAVE REQUESTS & APPROVAL ---
  if (path === '/api/tenant/leaves' && method === 'POST') {
    const b = await request.json();
    if (!b.from_date || !b.to_date || !b.reason) return jsonRes({ error: 'Dates and reason are required.' }, 400);
    await db.prepare('INSERT INTO staff_leaves (institute_id, user_id, staff_uid, staff_name, staff_role, from_date, to_date, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, "pending")')
      .bind(instId, user.id, user.staff_uid || '', user.name, user.role, b.from_date, b.to_date, String(b.reason).trim()).run();
    return jsonRes({ ok: true }, 201);
  }
  if (path === '/api/tenant/leaves/action' && method === 'POST') {
    if (user.role !== 'admin') return jsonRes({ error: 'Only Admin can approve/reject leave.' }, 403);
    const b = await request.json();
    if (b.action === 'delete') {
      if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Only Institute Admin can delete records.' }, 403);
      let delReason = String(b.reason || request.headers.get('X-Delete-Reason') || '').trim();
      try { delReason = decodeURIComponent(delReason); } catch {}
      if (delReason.length < 3) return jsonRes({ error: 'Delete reason/note (min 3 characters) is required.' }, 400);
      await softDeleteToTrash('staff_leaves', Number(b.id), '', delReason);
      await db.prepare('DELETE FROM staff_leaves WHERE id = ? AND institute_id = ?').bind(Number(b.id), instId).run();
      await logAudit(db, user.email, user.role, 'STAFF_LEAVE_DELETED', `Leave #${b.id} | Reason: ${delReason.slice(0, 300)}`, request);
    }
    else await db.prepare('UPDATE staff_leaves SET status = ? WHERE id = ? AND institute_id = ?').bind(b.action === 'approve' ? 'approved' : 'rejected', Number(b.id), instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/staff-users' && method === 'POST') {
    if (user.role !== 'admin') return jsonRes({ error: 'Only Institute Admin can manage staff accounts.' }, 403);
    const b = await request.json();
    const email = String(b.email || '').trim().toLowerCase();
    if (!email || !b.password || !b.name) return jsonRes({ error: 'Name, email & password required.' }, 400);
    const exists = await db.prepare('SELECT id FROM users WHERE lower(email) = ?').bind(email).first();
    if (exists) return jsonRes({ error: 'Email already in use.' }, 409);
    const role = ['manager', 'teacher', 'accountant'].includes(b.role) ? b.role : 'teacher';
    const prefix = role === 'manager' ? 'MGR' : role === 'accountant' ? 'ACC' : 'TCH';
    const staffUid = `${prefix}-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const hash = await hashPassword(b.password);
    await db.prepare('INSERT INTO users (institute_id, role, name, email, phone, staff_uid, designation, assigned_class, password_hash, status, login_count, login_approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, "active", 0, 0)')
      .bind(instId, role, String(b.name).trim(), email, String(b.phone || '').trim(), staffUid, String(b.designation || (role === 'accountant' ? 'Accountant' : 'Teacher')).trim(), String(b.assigned_class || 'ALL').trim(), hash).run();
    await logAudit(db, user.email, user.role, 'STAFF_USER_CREATED', `${staffUid} | ${email} (${role})`, request);
    return jsonRes({ ok: true, staff_uid: staffUid }, 201);
  }
  if (path === '/api/tenant/staff-users/action' && method === 'POST') {
    if (user.role !== 'admin') return jsonRes({ error: 'Admin only' }, 403);
    const b = await request.json();
    const id = Number(b.id);
    if (id === user.id) return jsonRes({ error: 'Cannot modify own admin account here.' }, 400);
    if (b.action === 'approve_login') {
      await db.prepare('UPDATE users SET login_approved = 1 WHERE id = ? AND institute_id = ?').bind(id, instId).run();
    } else if (b.action === 'reset_2fa') {
      await db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = "", totp_backup_codes = "" WHERE id = ? AND institute_id = ?').bind(id, instId).run();
      await logAudit(db, user.email, user.role, 'STAFF_2FA_RESET', `Staff User #${id}`, request);
    } else if (b.action === 'toggle_status') {
      await db.prepare('UPDATE users SET status = CASE WHEN status = "active" THEN "suspended" ELSE "active" END WHERE id = ? AND institute_id = ?').bind(id, instId).run();
    } else if (b.action === 'reset_password') {
      if (!b.new_password || String(b.new_password).length < 6) return jsonRes({ error: 'Password must be at least 6 characters.' }, 400);
      const nextHash = await hashPassword(b.new_password);
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND institute_id = ?').bind(nextHash, id, instId).run();
    }
    return jsonRes({ ok: true });
  }

  if (path.startsWith('/api/tenant/staff-users/') && method === 'DELETE') {
    if (user.role !== 'admin') return jsonRes({ error: 'Admin only' }, 403);
    const id = Number(path.split('/').pop());
    if (id === user.id) return jsonRes({ error: 'Cannot delete your own admin account.' }, 400);
    await softDeleteToTrash('staff-users', id, '', deleteReasonNote);
    await db.prepare('DELETE FROM users WHERE id = ? AND institute_id = ?').bind(id, instId).run();
    return jsonRes({ ok: true });
  }

  // --- v18: BULK CSV STUDENT IMPORT & YEARLY CLASS PROMOTION ---
  if (path === '/api/tenant/students/bulk-import' && method === 'POST') {
    const b = await request.json();
    const rows = Array.isArray(b.rows) ? b.rows : [];
    let imported = 0;
    let historyRecords = 0;
    for (const r of rows) {
      if (!r.name || !r.class_name) continue;
      const uid = r.student_uid || `STD-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const ins = await db.prepare(`INSERT INTO students (institute_id, student_uid, name, father_name, guardian_phone, class_name, section, study_group, shift_name, roll_no, monthly_fee, boarding_type, admission_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`)
        .bind(instId, uid, String(r.name).trim(), String(r.father_name || ''), String(r.guardian_phone || ''), String(r.class_name).trim(), String(r.section || 'A'), String(r.study_group || 'General').trim(), String(r.shift_name || 'Morning').trim(), padRoll(r.roll_no), Number(r.monthly_fee || 0), r.boarding_type === 'residential' ? 'residential' : 'day', todayISO()).run();
      const newStuId = ins.meta?.last_row_id;
      const prevDue = Math.max(0, Number(r.previous_due || 0));
      const prevPaid = Math.max(0, Number(r.previous_paid || 0));
      if (newStuId && (prevDue > 0 || prevPaid > 0)) {
        const totAmt = prevDue + prevPaid;
        const stLabel = prevDue > 0 ? (prevPaid > 0 ? 'partial' : 'due') : 'paid';
        const rcpt = `MIG-${instId}-${newStuId}-${Math.floor(100 + Math.random() * 900)}`;
        const hNote = String(r.history_note || 'Opening Balance / Previous History').trim();
        await db.prepare(`INSERT INTO fees (institute_id, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, receipt_no, paid_date, status, note) VALUES (?, ?, 'Previous Balance', ?, ?, ?, ?, 'Migration', ?, ?, ?, ?)`)
          .bind(instId, newStuId, hNote, totAmt, prevPaid, prevDue, rcpt, todayISO(), stLabel, `Migrated History: Paid ৳${prevPaid}, Due ৳${prevDue}`).run();
        historyRecords++;
      }
      imported++;
    }
    return jsonRes({ ok: true, imported, history_records: historyRecords });
  }
  if (path === '/api/tenant/fees/bulk-import' && method === 'POST') {
    const b = await request.json();
    const rows = Array.isArray(b.rows) ? b.rows : [];
    const stuList = (await db.prepare('SELECT id, student_uid, class_name, roll_no, name FROM students WHERE institute_id = ?').bind(instId).all()).results;
    let imported = 0;
    for (const r of rows) {
      const ref = String(r.student_ref || r.student_id || '').trim();
      const cls = String(r.class_name || '').trim().toLowerCase();
      let st = null;
      if (/^\d+$/.test(ref)) st = stuList.find(s => Number(s.id) === Number(ref));
      if (!st && ref) st = stuList.find(s => String(s.student_uid || '').toLowerCase() === ref.toLowerCase());
      if (!st && ref && cls) st = stuList.find(s => String(s.class_name || '').toLowerCase() === cls && (padRoll(s.roll_no) === padRoll(ref) || String(s.roll_no) === ref));
      if (!st) continue;
      const amt = Math.max(0, Number(r.amount || 0));
      const paid = Math.max(0, Number(r.paid_amount || 0));
      const due = Math.max(0, amt - paid);
      if (amt <= 0 && paid <= 0) continue;
      const stLabel = due > 0 ? (paid > 0 ? 'partial' : 'due') : 'paid';
      const rcpt = String(r.receipt_no || `HIS-${instId}-${st.id}-${Math.floor(1000 + Math.random() * 9000)}`).trim();
      await db.prepare(`INSERT INTO fees (institute_id, student_id, fee_type, month_label, amount, paid_amount, due_amount, method, receipt_no, paid_date, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(instId, st.id, String(r.fee_type || 'Tuition Fee').trim(), String(r.month_label || 'Previous History').trim(), amt || paid, paid, due, String(r.method || 'Cash').trim(), rcpt, String(r.paid_date || todayISO()).trim(), stLabel, String(r.note || 'Imported Old History').trim()).run();
      imported++;
    }
    return jsonRes({ ok: true, imported });
  }
  if (path === '/api/tenant/marks/bulk-import' && method === 'POST') {
    const b = await request.json();
    const rows = Array.isArray(b.rows) ? b.rows : [];
    const stuList = (await db.prepare('SELECT id, student_uid, class_name, roll_no FROM students WHERE institute_id = ?').bind(instId).all()).results;
    const examList = (await db.prepare('SELECT id, title_en, class_name, term, academic_year FROM exams WHERE institute_id = ?').bind(instId).all()).results;
    let imported = 0;
    const calcGpa = (obt, full) => {
      const pct = full > 0 ? (obt / full) * 100 : 0;
      if (pct >= 80) return { grade: 'A+', gpa: 5.0 };
      if (pct >= 70) return { grade: 'A', gpa: 4.0 };
      if (pct >= 60) return { grade: 'A-', gpa: 3.5 };
      if (pct >= 50) return { grade: 'B', gpa: 3.0 };
      if (pct >= 40) return { grade: 'C', gpa: 2.0 };
      if (pct >= 33) return { grade: 'D', gpa: 1.0 };
      return { grade: 'F', gpa: 0.0 };
    };
    for (const r of rows) {
      const ref = String(r.student_ref || '').trim();
      const cls = String(r.class_name || '').trim();
      const subj = String(r.subject || '').trim();
      if (!ref || !subj) continue;
      let st = null;
      if (/^\d+$/.test(ref)) st = stuList.find(s => Number(s.id) === Number(ref));
      if (!st) st = stuList.find(s => String(s.student_uid || '').toLowerCase() === ref.toLowerCase());
      if (!st && cls) st = stuList.find(s => String(s.class_name || '').toLowerCase() === cls.toLowerCase() && (padRoll(s.roll_no) === padRoll(ref) || String(s.roll_no) === ref));
      if (!st) continue;
      const exTitle = String(r.exam_title || 'Annual Exam').trim();
      const exTerm = String(r.term || 'Final').trim();
      const exYear = String(r.academic_year || new Date().getFullYear()).trim();
      const exCls = cls || st.class_name;
      let ex = examList.find(e => String(e.title_en || '').toLowerCase() === exTitle.toLowerCase() && String(e.class_name || '').toLowerCase() === exCls.toLowerCase());
      if (!ex) {
        const insEx = await db.prepare(`INSERT INTO exams (institute_id, title_en, title_bn, class_name, term, academic_year) VALUES (?, ?, ?, ?, ?, ?)`).bind(instId, exTitle, exTitle, exCls, exTerm, exYear).run();
        ex = { id: insEx.meta?.last_row_id, title_en: exTitle, class_name: exCls, term: exTerm, academic_year: exYear };
        examList.push(ex);
      }
      const fullM = Math.max(1, Number(r.full_marks || 100));
      const obtM = Math.max(0, Number(r.obtained_marks || 0));
      const { grade, gpa } = calcGpa(obtM, fullM);
      await db.prepare(`INSERT INTO marks (institute_id, exam_id, student_id, subject, full_marks, obtained_marks, grade, gpa) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(instId, ex.id, st.id, subj, fullM, obtM, grade, gpa).run();
      imported++;
    }
    return jsonRes({ ok: true, imported });
  }
  if (path === '/api/tenant/payroll/bulk-import' && method === 'POST') {
    if (user.role !== 'admin' && user.role !== 'accountant' && user.role !== 'superadmin') return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const pg = await checkPlanFeature(db, inst, 'payroll', user.role);
    if (!pg.ok) return jsonRes({ error: pg.error, upgrade_required: true }, 403);
    const b = await request.json();
    const rows = Array.isArray(b.rows) ? b.rows : [];
    const tcList = (await db.prepare('SELECT id, emp_code, name, basic_salary FROM teachers WHERE institute_id = ?').bind(instId).all()).results;
    let imported = 0;
    for (const r of rows) {
      const ref = String(r.teacher_ref || '').trim();
      if (!ref) continue;
      let tc = null;
      if (/^\d+$/.test(ref)) tc = tcList.find(t => Number(t.id) === Number(ref));
      if (!tc) tc = tcList.find(t => String(t.emp_code || '').toLowerCase() === ref.toLowerCase());
      if (!tc) tc = tcList.find(t => String(t.name || '').toLowerCase() === ref.toLowerCase());
      if (!tc) continue;
      const basic = Math.max(0, Number(r.basic_salary ?? tc.basic_salary ?? 0));
      const bonus = Math.max(0, Number(r.bonus || 0));
      const ded = Math.max(0, Number(r.deduction || 0));
      const net = Math.max(0, basic + bonus - ded);
      const month = String(r.month_label || 'Previous Salary').trim();
      const paidDate = String(r.paid_date || todayISO()).trim();
      await db.prepare(`INSERT INTO payroll (institute_id, teacher_id, month_label, basic_salary, bonus, deduction, net_salary, status, paid_date, method, note) VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`)
        .bind(instId, tc.id, month, basic, bonus, ded, net, paidDate, String(r.method || 'Cash').trim(), String(r.note || '').trim()).run();
      imported++;
    }
    return jsonRes({ ok: true, imported });
  }
  if (path === '/api/tenant/teachers/bulk-import' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    const rows = Array.isArray(b.rows) ? b.rows : [];
    let imported = 0;
    for (const r of rows) {
      if (!r.name) continue;
      const empCode = String(r.emp_code || `EMP-${Math.floor(1000 + Math.random() * 9000)}`).trim();
      await db.prepare(`INSERT INTO teachers (institute_id, emp_code, name, designation, subject, phone, email, basic_salary, joining_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`)
        .bind(instId, empCode, String(r.name).trim(), String(r.designation || 'Assistant Teacher').trim(), String(r.subject || 'General').trim(), String(r.phone || '').trim(), String(r.email || '').trim(), Math.max(0, Number(r.basic_salary || 0)), String(r.joining_date || todayISO()).trim()).run();
      imported++;
    }
    return jsonRes({ ok: true, imported });
  }
  if (path === '/api/tenant/students' && method === 'GET') {
    const limit = Math.min(500, Math.max(10, Number(url.searchParams.get('limit') || 100)));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const cls = String(url.searchParams.get('class_name') || '').trim();
    const conds = ['institute_id = ?'];
    const binds = [instId];
    if (cls) { conds.push('class_name = ?'); binds.push(cls); }
    if (q) { conds.push('(lower(name) LIKE ? OR lower(student_uid) LIKE ? OR lower(roll_no) LIKE ?)'); binds.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const whereSql = conds.join(' AND ');
    const total = (await db.prepare(`SELECT COUNT(*) as c FROM students WHERE ${whereSql}`).bind(...binds).first())?.c || 0;
    const rows = (await db.prepare(`SELECT * FROM students WHERE ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all()).results;
    return jsonRes({ students: rows, total, limit, offset });
  }

  if (path === '/api/tenant/restore-backup' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required to restore backup.' }, 403);
    const b = await request.json();
    const source = b.data && typeof b.data === 'object' ? b.data : b;
    const tables = source.tables;
    if (source.format !== 'Institute360-Tenant-Backup' || Number(source.version) < 2 || !tables || typeof tables !== 'object' || Array.isArray(tables)) return jsonRes({ error: 'Unsupported backup. Export a fresh Institute360 tenant backup (version 2) before restoring.' }, 400);
    const backupCode = String((source.institute || {}).code || '').trim().toUpperCase();
    if (!backupCode || backupCode !== String(inst?.code || '').trim().toUpperCase()) return jsonRes({ error: 'Backup institute identity is missing or does not match this institute. Restore blocked.' }, 403);
    const allowed = ['students','teachers','attendance','fees','donations','exams','marks','hifz_progress','payroll','expenses','notices','routines','homework','online_admissions','boarding_rooms','library_books','transport_routes','staff_leaves','staff_activity_logs','payments','support_tickets','custom_forms','custom_form_submissions','institute_addons','trash_bin'];
    const restoreOrder = allowed;
    const restored = {};
    let attempted = 0;
    const restoreStatements = [];
    for (const table of restoreOrder) {
      if (!Array.isArray(tables[table])) continue;
      if (attempted + tables[table].length > 50000) return jsonRes({ error: 'Tenant backup exceeds the 50,000-row safety limit. Split the export before restoring.' }, 413);
      const columns = (await db.prepare(`PRAGMA table_info(\"${table}\")`).all()).results.map(c => c.name);
      if (!columns.includes('institute_id')) continue;
      for (const row of tables[table]) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const keys = Object.keys(row).filter(k => columns.includes(k) && k !== 'institute_id');
        if (!keys.length) continue;
        const insertKeys = ['institute_id', ...keys];
        const sql = `INSERT OR IGNORE INTO \"${table}\" (${insertKeys.map(k => `\"${k}\"`).join(',')}) VALUES (${insertKeys.map(() => '?').join(',')})`;
        const values = keys.map(k => row[k] !== null && typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]);
        restoreStatements.push({ table, statement: db.prepare(sql).bind(instId, ...values) });
        attempted++;
        if (attempted > 50000) return jsonRes({ error: 'Tenant backup exceeds the 50,000-row safety limit. Split the export before restoring.' }, 413);
      }
    }
    for (let i = 0; i < restoreStatements.length; i += 50) {
      const chunk = restoreStatements.slice(i, i + 50);
      const results = await db.batch(chunk.map(entry => entry.statement));
      chunk.forEach((entry, index) => {
        restored[entry.table] = (restored[entry.table] || 0) + Number(results?.[index]?.meta?.changes || 0);
      });
    }
    const inserted = Object.values(restored).reduce((sum, n) => sum + Number(n || 0), 0);
    const skipped = Math.max(0, attempted - inserted);
    await logAudit(db, user.email, user.role, 'TENANT_BACKUP_RESTORED', `Attempted:${attempted}, Inserted:${inserted}, Skipped:${skipped}; ${JSON.stringify(restored)}`, request);
    return jsonRes({ ok: true, restored, attempted, inserted, skipped });
  }

  if (path === '/api/tenant/export-backup' && method === 'GET') {
    if (user.role !== 'admin' && user.role !== 'superadmin') return jsonRes({ error: 'Admin access required.' }, 403);
    const tbls = ['students','teachers','attendance','fees','payments','donations','exams','marks','hifz_progress','payroll','expenses','notices','routines','homework','online_admissions','boarding_rooms','library_books','transport_routes','staff_leaves','staff_activity_logs','support_tickets','custom_forms','custom_form_submissions','institute_addons','trash_bin'];
    const dump = { format: 'Institute360-Tenant-Backup', version: 2, exported_at: new Date().toISOString(), institute: { id: inst?.id, code: inst?.code, name_en: inst?.name_en, name_bn: inst?.name_bn }, tables: {} };
    for (const tb of tbls) {
      try {
        dump.tables[tb] = (await db.prepare(`SELECT * FROM ${tb} WHERE institute_id = ? ORDER BY id DESC`).bind(instId).all()).results;
      } catch {
        dump.tables[tb] = [];
      }
    }
    await logAudit(db, user.email, user.role, 'TENANT_BACKUP_EXPORT', `Inst #${instId} (${inst?.code || ''})`, request);
    return jsonRes(dump);
  }
  if (path === '/api/tenant/payroll/bulk-generate' && method === 'POST') {
    if (user.role !== 'admin' && user.role !== 'accountant' && user.role !== 'superadmin') return jsonRes({ error: 'Accounts or Admin access required.' }, 403);
    const pg = await checkPlanFeature(db, inst, 'payroll', user.role);
    if (!pg.ok) return jsonRes({ error: pg.error, upgrade_required: true }, 403);
    const b = await request.json();
    const monthLabel = String(b.month_label || '').trim();
    if (!monthLabel) return jsonRes({ error: 'Month / Bonus label is required.' }, 400);
    const bonusPct = Math.max(0, Number(b.bonus_percent || 0));
    const flatBonus = Math.max(0, Number(b.flat_bonus || 0));
    const method = String(b.method || 'Cash').trim();
    const note = String(b.note || '').trim();
    const paidDate = String(b.paid_date || todayISO()).trim();
    const activeTeachers = (await db.prepare('SELECT * FROM teachers WHERE institute_id = ? AND COALESCE(status, "active") = "active"').bind(instId).all()).results;
    const existing = (await db.prepare('SELECT teacher_id FROM payroll WHERE institute_id = ? AND lower(month_label) = lower(?)').bind(instId, monthLabel).all()).results;
    const doneSet = new Set(existing.map(x => Number(x.teacher_id)));
    let created = 0, skipped = 0;
    for (const tc of activeTeachers) {
      if (doneSet.has(Number(tc.id))) { skipped++; continue; }
      const basic = Math.max(0, Number(tc.basic_salary || 0));
      const bonus = Math.round(basic * (bonusPct / 100)) + flatBonus;
      const net = basic + bonus;
      await db.prepare(`INSERT INTO payroll (institute_id, teacher_id, month_label, basic_salary, bonus, deduction, net_salary, status, paid_date, method, note) VALUES (?, ?, ?, ?, ?, 0, ?, 'paid', ?, ?, ?)`)
        .bind(instId, tc.id, monthLabel, basic, bonus, net, paidDate, method, note).run();
      created++;
    }
    await logAudit(db, user.email, user.role, 'BULK_PAYROLL_GENERATED', `${monthLabel} | Created: ${created}, Skipped: ${skipped}`, request);
    return jsonRes({ ok: true, created, skipped });
  }
  if (path === '/api/tenant/students/promote' && method === 'POST') {
    if (!['admin', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin access required.' }, 403);
    const b = await request.json();
    const fromCls = String(b.from_class || '').trim();
    const toCls = String(b.to_class || '').trim();
    if (!fromCls || !toCls) return jsonRes({ error: 'Select both From Class and To Class.' }, 400);
    const selIds = Array.isArray(b.student_ids) ? b.student_ids.map(x => Number(x)).filter(x => x > 0) : null;
    const rollMap = (b.roll_updates && typeof b.roll_updates === 'object') ? b.roll_updates : {};
    let promotedCount = 0;
    if (selIds) {
      for (const sid of selIds) {
        const newRoll = rollMap[String(sid)] !== undefined ? padRoll(rollMap[String(sid)]) : null;
        if (toCls === 'ALUMNI') {
          const r = await db.prepare('UPDATE students SET status = "alumni" WHERE id = ? AND institute_id = ? AND class_name = ? AND status = "active"').bind(sid, instId, fromCls).run();
          promotedCount += Number(r?.meta?.changes || 0);
        } else if (newRoll) {
          const r = await db.prepare('UPDATE students SET class_name = ?, roll_no = ? WHERE id = ? AND institute_id = ? AND class_name = ? AND status = "active"').bind(toCls, newRoll, sid, instId, fromCls).run();
          promotedCount += Number(r?.meta?.changes || 0);
        } else {
          const r = await db.prepare('UPDATE students SET class_name = ? WHERE id = ? AND institute_id = ? AND class_name = ? AND status = "active"').bind(toCls, sid, instId, fromCls).run();
          promotedCount += Number(r?.meta?.changes || 0);
        }
      }
    } else {
      if (toCls === 'ALUMNI') {
        const r = await db.prepare('UPDATE students SET status = "alumni" WHERE institute_id = ? AND class_name = ? AND status = "active"').bind(instId, fromCls).run();
        promotedCount = Number(r?.meta?.changes || 0);
      } else {
        const r = await db.prepare('UPDATE students SET class_name = ? WHERE institute_id = ? AND class_name = ? AND status = "active"').bind(toCls, instId, fromCls).run();
        promotedCount = Number(r?.meta?.changes || 0);
      }
    }
    await logAudit(db, user.email, user.role, 'CLASS_PROMOTION', `${fromCls} -> ${toCls} (${promotedCount} students)`, request);
    return jsonRes({ ok: true, promoted_count: promotedCount });
  }
  if (path === '/api/tenant/students/assign-room' && method === 'POST') {
    const b = await request.json();
    const roomNo = String(b.room_no || '').trim();
    const stuId = Number(b.student_id || 0);
    if (!stuId) return jsonRes({ error: 'Student ID is required.' }, 400);
    if (roomNo) {
      const room = await db.prepare('SELECT capacity FROM boarding_rooms WHERE institute_id = ? AND room_no = ?').bind(instId, roomNo).first();
      if (room && Number(room.capacity || 0) > 0) {
        const occ = Number((await db.prepare('SELECT COUNT(*) as c FROM students WHERE institute_id = ? AND room_no = ? AND id != ? AND status = "active"').bind(instId, roomNo, stuId).first())?.c || 0);
        if (occ >= Number(room.capacity)) {
          return jsonRes({ error: `Room ${roomNo} is already at full capacity (${room.capacity} seats).` }, 409);
        }
      }
    }
    await db.prepare('UPDATE students SET boarding_type = "residential", room_no = ? WHERE id = ? AND institute_id = ?')
      .bind(roomNo, stuId, instId).run();
    return jsonRes({ ok: true });
  }

  // --- v18: BOARDING ROOMS ---
  if (path === '/api/tenant/boarding-rooms' && method === 'POST') {
    const b = await request.json();
    await db.prepare('INSERT INTO boarding_rooms (institute_id, room_no, building_name, capacity, warden_name, monthly_seat_fee) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(instId, String(b.room_no).trim(), String(b.building_name || 'Main Boarding'), Number(b.capacity || 10), String(b.warden_name || ''), Number(b.monthly_seat_fee || 0)).run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/boarding-rooms/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('boarding-rooms', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM boarding_rooms WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  // --- v18: BULK SMS GATEWAY (BulkSMSBD / GreenWeb) ---
  if (path === '/api/tenant/sms/send' && method === 'POST') {
    if (!['admin', 'manager', 'superadmin'].includes(user.role)) return jsonRes({ error: 'Admin or Manager access required to send SMS.' }, 403);
    const sg = await checkPlanFeature(db, inst, 'sms', user.role);
    if (!sg.ok) return jsonRes({ error: sg.error, upgrade_required: true }, 403);
    const b = await request.json();
    if (!inst?.sms_api_key) return jsonRes({ error: 'Configure SMS API Key in Branding & Subscription settings first.' }, 400);
    if (!await consumeRateLimit(db, `sms-hr:${instId}`, 100, 3600) || !await consumeRateLimit(db, `sms-day:${instId}`, 300, 86400)) {
      return jsonRes({ error: 'SMS rate limit reached (max 100/hour, 300/day per institute).' }, 429);
    }
    const phone = String(b.phone || '').replace(/[^0-9]/g, '');
    const msg = String(b.message || '').trim().slice(0, 640);
    if (phone.length < 10 || phone.length > 15 || !msg) return jsonRes({ error: 'Valid phone number (10–15 digits) and message are required.' }, 400);
    let smsUrl = '';
    if (inst.sms_provider === 'greenweb') {
      smsUrl = `https://api.greenweb.com.bd/api.php?token=${encodeURIComponent(inst.sms_api_key)}&to=${encodeURIComponent(phone)}&message=${encodeURIComponent(msg)}`;
    } else {
      smsUrl = `https://bulksmsbd.net/api/smsapi?api_key=${encodeURIComponent(inst.sms_api_key)}&type=text&number=${encodeURIComponent(phone)}&senderid=${encodeURIComponent(inst.sms_sender_id || '8809617611000')}&message=${encodeURIComponent(msg)}`;
    }
    const resp = await fetch(smsUrl);
    const txt = await resp.text();
    return jsonRes({ ok: resp.ok, gateway_response: txt.slice(0, 160) });
  }

  // --- v28: LIBRARY & TRANSPORT ROUTES ---
  if (path === '/api/tenant/library' && method === 'POST') {
    const b = await request.json();
    if (b.action === 'toggle_issue' && b.id) {
      const nextStatus = b.issued_to ? 'issued' : 'available';
      await db.prepare('UPDATE library_books SET issued_to = ?, issue_date = ?, status = ? WHERE id = ? AND institute_id = ?')
        .bind(String(b.issued_to || ''), b.issued_to ? todayISO() : '', nextStatus, Number(b.id), instId).run();
      return jsonRes({ ok: true });
    }
    const code = b.book_code || `BK-${Math.floor(1000 + Math.random() * 9000)}`;
    await db.prepare('INSERT INTO library_books (institute_id, book_code, title, author, category, status) VALUES (?, ?, ?, ?, ?, "available")')
      .bind(instId, code, String(b.title).trim(), String(b.author || ''), String(b.category || 'General')).run();
    return jsonRes({ ok: true }, 201);
  }
  if (path.startsWith('/api/tenant/library/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('library', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM library_books WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }
  if (path === '/api/tenant/transport' && method === 'POST') {
    const b = await request.json();
    await db.prepare('INSERT INTO transport_routes (institute_id, route_name, vehicle_no, driver_name, driver_phone, monthly_fare, pickup_points) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(instId, String(b.route_name).trim(), String(b.vehicle_no || ''), String(b.driver_name || ''), String(b.driver_phone || ''), Number(b.monthly_fare || 0), String(b.pickup_points || '')).run();
    return jsonRes({ ok: true }, 201);
  }
  if (path.startsWith('/api/tenant/transport/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('transport', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM transport_routes WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  if (path === '/api/tenant/homework' && method === 'POST') {
    const b = await request.json();
    await db.prepare(`INSERT INTO homework (institute_id, class_name, subject, title, details, due_date, teacher_name, shift_name, section) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(instId, b.class_name, b.subject, b.title, b.details || '', b.due_date || todayISO(), b.teacher_name || '', b.shift_name || 'Morning', b.section || 'A').run();
    return jsonRes({ ok: true });
  }
  if (path.startsWith('/api/tenant/homework/') && method === 'DELETE') {
    const delId = Number(path.split('/').pop());
    await softDeleteToTrash('homework', delId, '', deleteReasonNote);
    await db.prepare('DELETE FROM homework WHERE id = ? AND institute_id = ?').bind(delId, instId).run();
    return jsonRes({ ok: true });
  }

  return jsonRes({ error: 'API endpoint not found' }, 404);
}
