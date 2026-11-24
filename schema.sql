-- Institute360 v2 Multi-Tenant School & Madrasha Management SaaS Schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name_en TEXT NOT NULL,
  name_bn TEXT NOT NULL,
  price_monthly INTEGER NOT NULL DEFAULT 0,
  price_yearly INTEGER NOT NULL DEFAULT 0,
  max_students INTEGER NOT NULL DEFAULT 200,
  max_teachers INTEGER NOT NULL DEFAULT 25,
  features_en TEXT DEFAULT '',
  features_bn TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS institutes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name_en TEXT NOT NULL,
  name_bn TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'school', -- 'school' | 'alia' | 'qawmi'
  eiin TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  division TEXT DEFAULT 'Chattogram',
  logo_data TEXT DEFAULT '',
  principal_name TEXT DEFAULT '',
  principal_title TEXT DEFAULT 'Principal / Headmaster',
  principal_speech TEXT DEFAULT '',
  signature_data TEXT DEFAULT '',
  plan_id INTEGER DEFAULT 1,
  billing_cycle TEXT DEFAULT 'monthly',
  status TEXT NOT NULL DEFAULT 'trial', -- 'active' | 'trial' | 'pending' | 'suspended' | 'expired'
  subscription_start TEXT DEFAULT '',
  subscription_end TEXT DEFAULT '',
  api_key TEXT DEFAULT '',
  allowed_domains TEXT DEFAULT '*',
  integration_enabled INTEGER NOT NULL DEFAULT 1,
  custom_domain TEXT DEFAULT '',
  fee_payment_info TEXT DEFAULT '',
  sms_provider TEXT DEFAULT 'bulksmsbd',
  sms_api_key TEXT DEFAULT '',
  sms_sender_id TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER, -- NULL for Super Admin
  role TEXT NOT NULL DEFAULT 'admin', -- 'superadmin' | 'admin' | 'teacher' | 'accountant'
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  plan_id INTEGER NOT NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'bKash',
  trx_id TEXT NOT NULL,
  sender_phone TEXT DEFAULT '',
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  reviewed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS online_admissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  applicant_name TEXT NOT NULL,
  father_name TEXT DEFAULT '',
  mother_name TEXT DEFAULT '',
  guardian_phone TEXT NOT NULL,
  class_name TEXT NOT NULL,
  boarding_type TEXT DEFAULT 'day',
  previous_school TEXT DEFAULT '',
  address TEXT DEFAULT '',
  source_domain TEXT DEFAULT 'Institute360',
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  student_uid TEXT NOT NULL,
  name TEXT NOT NULL,
  father_name TEXT DEFAULT '',
  mother_name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  guardian_phone TEXT DEFAULT '',
  class_name TEXT NOT NULL,
  section TEXT DEFAULT 'A',
  roll_no TEXT DEFAULT '1',
  gender TEXT DEFAULT 'Male',
  dob TEXT DEFAULT '',
  blood_group TEXT DEFAULT '',
  address TEXT DEFAULT '',
  admission_date TEXT DEFAULT '',
  monthly_fee INTEGER DEFAULT 0,
  boarding_type TEXT DEFAULT 'day', -- 'day' | 'residential'
  room_no TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  photo_data TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  emp_code TEXT NOT NULL,
  name TEXT NOT NULL,
  designation TEXT DEFAULT 'Assistant Teacher',
  subject TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  qualification TEXT DEFAULT '',
  joining_date TEXT DEFAULT '',
  basic_salary INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  photo_data TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'student',
  target_id INTEGER NOT NULL,
  class_name TEXT DEFAULT '',
  att_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  receipt_no TEXT NOT NULL,
  student_id INTEGER NOT NULL,
  fee_type TEXT NOT NULL DEFAULT 'tuition',
  month_label TEXT DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  due_amount INTEGER NOT NULL DEFAULT 0,
  method TEXT DEFAULT 'Cash',
  status TEXT NOT NULL DEFAULT 'paid',
  paid_date TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  receipt_no TEXT NOT NULL,
  donor_name TEXT NOT NULL,
  donor_phone TEXT DEFAULT '',
  fund_type TEXT NOT NULL DEFAULT 'lillah',
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT DEFAULT 'Cash',
  donation_date TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  title_en TEXT NOT NULL,
  title_bn TEXT DEFAULT '',
  term TEXT DEFAULT 'Final',
  academic_year TEXT DEFAULT '2026',
  class_name TEXT NOT NULL,
  start_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'published',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS marks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  exam_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  subject TEXT NOT NULL,
  full_marks INTEGER NOT NULL DEFAULT 100,
  obtained_marks REAL NOT NULL DEFAULT 0,
  grade TEXT DEFAULT '',
  gpa REAL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS hifz_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  record_date TEXT NOT NULL,
  current_para INTEGER DEFAULT 1,
  sabak TEXT DEFAULT '',
  sabki TEXT DEFAULT '',
  amokhta TEXT DEFAULT '',
  quality TEXT DEFAULT 'excellent',
  teacher_note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payroll (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  month_label TEXT NOT NULL,
  basic_salary INTEGER DEFAULT 0,
  bonus INTEGER DEFAULT 0,
  deduction INTEGER DEFAULT 0,
  net_salary INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'paid',
  paid_date TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'Utility',
  title TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  expense_date TEXT NOT NULL,
  method TEXT DEFAULT 'Cash',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all',
  notice_date TEXT NOT NULL,
  is_pinned INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS routines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  class_name TEXT NOT NULL,
  day_name TEXT NOT NULL,
  period_no INTEGER DEFAULT 1,
  time_slot TEXT NOT NULL,
  subject TEXT NOT NULL,
  teacher_name TEXT DEFAULT '',
  room_no TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_students_inst ON students(institute_id);
CREATE INDEX IF NOT EXISTS idx_teachers_inst ON teachers(institute_id);
CREATE INDEX IF NOT EXISTS idx_attendance_inst_date ON attendance(institute_id, att_date);
CREATE INDEX IF NOT EXISTS idx_fees_inst ON fees(institute_id);
CREATE INDEX IF NOT EXISTS idx_marks_inst_exam ON marks(institute_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_hifz_inst ON hifz_progress(institute_id);
CREATE INDEX IF NOT EXISTS idx_donations_inst ON donations(institute_id);
CREATE INDEX IF NOT EXISTS idx_admissions_inst ON online_admissions(institute_id);

CREATE TABLE IF NOT EXISTS homework (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  class_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT DEFAULT '',
  due_date TEXT DEFAULT '',
  teacher_name TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS lead_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_type TEXT NOT NULL DEFAULT 'demo', -- 'demo' | 'partner'
  name TEXT NOT NULL,
  institute_name TEXT DEFAULT '',
  phone TEXT NOT NULL,
  division TEXT DEFAULT 'Chattogram',
  message TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new', -- 'new' | 'contacted' | 'converted'
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_homework_inst ON homework(institute_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_email TEXT NOT NULL,
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  target TEXT DEFAULT '',
  ip_address TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS boarding_rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  room_no TEXT NOT NULL,
  building_name TEXT DEFAULT 'Main Boarding',
  capacity INTEGER DEFAULT 10,
  warden_name TEXT DEFAULT '',
  monthly_seat_fee INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_boarding_inst ON boarding_rooms(institute_id);
