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
  document_signatures TEXT DEFAULT '{}',
  parent_institute_id INTEGER DEFAULT NULL,
  branch_name TEXT DEFAULT '',
  plan_id INTEGER DEFAULT 1,
  billing_cycle TEXT DEFAULT 'monthly',
  status TEXT NOT NULL DEFAULT 'trial', -- 'active' | 'trial' | 'pending' | 'suspended' | 'expired'
  subscription_start TEXT DEFAULT '',
  subscription_end TEXT DEFAULT '',
  api_key TEXT DEFAULT '',
  allowed_domains TEXT DEFAULT '*',
  integration_enabled INTEGER NOT NULL DEFAULT 1,
  referred_by TEXT DEFAULT '',
  custom_domain TEXT DEFAULT '',
  fee_payment_info TEXT DEFAULT '',
  fee_charge_percent REAL DEFAULT 1.5,
  fee_payment_mode TEXT DEFAULT 'manual',
  fee_payment_methods TEXT DEFAULT 'bKash,Nagad,Rocket,Bank',
  sms_provider TEXT DEFAULT 'bulksmsbd',
  sms_api_key TEXT DEFAULT '',
  sms_sender_id TEXT DEFAULT '',
  campus_lat REAL DEFAULT 0,
  campus_lng REAL DEFAULT 0,
  campus_radius_m INTEGER DEFAULT 50,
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
  staff_uid TEXT DEFAULT '',
  designation TEXT DEFAULT '',
  assigned_class TEXT DEFAULT 'ALL',
  sa_role TEXT DEFAULT 'owner',
  access_expires_at TEXT DEFAULT '',
  last_login_at TEXT DEFAULT '',
  login_count INTEGER NOT NULL DEFAULT 0,
  totp_secret TEXT DEFAULT '',
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  login_approved INTEGER NOT NULL DEFAULT 1,
  totp_backup_codes TEXT DEFAULT '',
  last_login_ip TEXT DEFAULT '',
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
  study_group TEXT DEFAULT 'General',
  shift_name TEXT DEFAULT 'Morning',
  roll_no TEXT DEFAULT '01',
  gender TEXT DEFAULT 'Male',
  dob TEXT DEFAULT '',
  blood_group TEXT DEFAULT '',
  address TEXT DEFAULT '',
  admission_date TEXT DEFAULT '',
  monthly_fee INTEGER DEFAULT 0,
  fee_waiver_type TEXT DEFAULT 'none',
  fee_waiver_percent INTEGER DEFAULT 0,
  fee_waiver_note TEXT DEFAULT '',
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
  is_optional INTEGER NOT NULL DEFAULT 0,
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
  shift_name TEXT DEFAULT 'Morning',
  section TEXT DEFAULT 'A',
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
  shift_name TEXT DEFAULT 'Morning',
  section TEXT DEFAULT 'A',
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

CREATE TABLE IF NOT EXISTS staff_activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  staff_uid TEXT DEFAULT '',
  actor_name TEXT DEFAULT '',
  actor_email TEXT NOT NULL,
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  details TEXT DEFAULT '',
  ip_address TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_staff_act_inst ON staff_activity_logs(institute_id, id DESC);

CREATE TABLE IF NOT EXISTS staff_leaves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  staff_uid TEXT DEFAULT '',
  staff_name TEXT NOT NULL,
  staff_role TEXT DEFAULT 'teacher',
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_leaves_inst ON staff_leaves(institute_id);

CREATE TABLE IF NOT EXISTS library_books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  book_code TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT DEFAULT '',
  category TEXT DEFAULT 'General',
  issued_to TEXT DEFAULT '',
  issue_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available', -- 'available' | 'issued'
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transport_routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  route_name TEXT NOT NULL,
  vehicle_no TEXT DEFAULT '',
  driver_name TEXT DEFAULT '',
  driver_phone TEXT DEFAULT '',
  monthly_fare INTEGER DEFAULT 0,
  pickup_points TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lib_inst ON library_books(institute_id);
CREATE INDEX IF NOT EXISTS idx_trans_inst ON transport_routes(institute_id);

CREATE TABLE IF NOT EXISTS auto_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  backup_date TEXT NOT NULL,
  summary_text TEXT DEFAULT '',
  payload_json TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_ref TEXT UNIQUE NOT NULL,
  institute_id INTEGER,
  user_id INTEGER,
  student_id INTEGER,
  payment_category TEXT NOT NULL DEFAULT 'subscription', -- 'subscription' | 'student_fee'
  plan_id INTEGER,
  billing_cycle TEXT DEFAULT 'monthly',
  base_amount REAL NOT NULL DEFAULT 0,
  charge_percent REAL NOT NULL DEFAULT 1.5,
  charge_amount INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'bKash',
  trx_id TEXT UNIQUE,
  sender_phone TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'paid' | 'failed' | 'refunded' | 'under_review'
  subscription_applied INTEGER NOT NULL DEFAULT 0,
  gateway_payload TEXT DEFAULT '',
  note TEXT DEFAULT '',
  reviewed_by TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);


-- Additional tables aligned with the Worker runtime schema.
CREATE TABLE IF NOT EXISTS error_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT DEFAULT '', method TEXT DEFAULT '', message TEXT DEFAULT '', actor_email TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS trash_bin (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, entity_type TEXT NOT NULL, record_id INTEGER NOT NULL, title TEXT DEFAULT '', record_json TEXT NOT NULL, delete_reason TEXT DEFAULT '', deleted_by_email TEXT DEFAULT '', deleted_by_name TEXT DEFAULT '', deleted_at TEXT DEFAULT (datetime('now')), expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS promo_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, discount_type TEXT NOT NULL DEFAULT 'percent', discount_value REAL NOT NULL DEFAULT 10, max_uses INTEGER NOT NULL DEFAULT 0, used_count INTEGER NOT NULL DEFAULT 0, expires_at TEXT DEFAULT '', note TEXT DEFAULT '', partner_name TEXT DEFAULT '', commission_percent REAL NOT NULL DEFAULT 0, applicable_plan TEXT DEFAULT 'ALL', is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS partner_payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id INTEGER NOT NULL, promo_code TEXT NOT NULL, partner_name TEXT DEFAULT '', amount INTEGER NOT NULL DEFAULT 0, method TEXT DEFAULT 'bKash', trx_id TEXT DEFAULT '', note TEXT DEFAULT '', paid_date TEXT NOT NULL, paid_by TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS addon_catalog (id INTEGER PRIMARY KEY AUTOINCREMENT, feature_key TEXT UNIQUE NOT NULL, name_en TEXT NOT NULL, name_bn TEXT DEFAULT '', description_en TEXT DEFAULT '', description_bn TEXT DEFAULT '', category TEXT DEFAULT 'feature', billing_type TEXT NOT NULL DEFAULT 'monthly', price_bdt INTEGER NOT NULL DEFAULT 500, quota_students INTEGER NOT NULL DEFAULT 0, quota_teachers INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 10, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS institute_addons (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, addon_id INTEGER NOT NULL, feature_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', fee_paid INTEGER NOT NULL DEFAULT 0, payment_method TEXT DEFAULT 'bKash', trx_id TEXT DEFAULT '', note TEXT DEFAULT '', granted_by TEXT DEFAULT '', starts_at TEXT DEFAULT '', expires_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS support_tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, institute_code TEXT DEFAULT '', institute_name TEXT DEFAULT '', created_by_email TEXT DEFAULT '', subject TEXT NOT NULL, category TEXT DEFAULT 'General', message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', admin_reply TEXT DEFAULT '', replied_by TEXT DEFAULT '', replied_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS custom_forms (id INTEGER PRIMARY KEY AUTOINCREMENT, institute_id INTEGER NOT NULL, form_code TEXT UNIQUE NOT NULL, title TEXT NOT NULL, description TEXT DEFAULT '', target_class TEXT DEFAULT 'ALL', fields_json TEXT NOT NULL DEFAULT '[]', is_active INTEGER NOT NULL DEFAULT 1, deadline TEXT DEFAULT '', created_by TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS custom_form_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, form_id INTEGER NOT NULL, institute_id INTEGER NOT NULL, student_id INTEGER, student_uid TEXT DEFAULT '', student_name TEXT NOT NULL, class_name TEXT DEFAULT '', roll_no TEXT DEFAULT '', phone TEXT DEFAULT '', answers_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'submitted', admin_note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));

-- Runtime indexes.
CREATE INDEX IF NOT EXISTS idx_students_inst_cls ON students (institute_id, class_name, status);
CREATE INDEX IF NOT EXISTS idx_fees_inst_stu ON fees (institute_id, student_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_inst_st ON payments (institute_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_trx ON payments (trx_id);
CREATE INDEX IF NOT EXISTS idx_payroll_inst_tc ON payroll (institute_id, teacher_id);
CREATE INDEX IF NOT EXISTS idx_marks_inst_ex_st ON marks (institute_id, exam_id, student_id);
CREATE INDEX IF NOT EXISTS idx_admissions_inst_st ON online_admissions (institute_id, status);
CREATE INDEX IF NOT EXISTS idx_trash_inst ON trash_bin (institute_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_promo_code ON promo_codes (code, is_active);
CREATE INDEX IF NOT EXISTS idx_inst_addons ON institute_addons (institute_id, feature_key, status);
CREATE INDEX IF NOT EXISTS idx_tickets_inst ON support_tickets (institute_id, status);
CREATE INDEX IF NOT EXISTS idx_custom_forms_inst ON custom_forms (institute_id, is_active);
CREATE INDEX IF NOT EXISTS idx_form_subs_form ON custom_form_submissions (form_id, institute_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fees_inst_receipt_uniq ON fees (institute_id, receipt_no) WHERE receipt_no IS NOT NULL AND trim(receipt_no) != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_inst_uid_uniq ON students (institute_id, student_uid) WHERE student_uid IS NOT NULL AND trim(student_uid) != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_inst_emp_uniq ON teachers (institute_id, emp_code) WHERE emp_code IS NOT NULL AND trim(emp_code) != '';


-- Backwards-compatible tenant relationship guards. These triggers protect new writes
-- without requiring a destructive rebuild of legacy tables.
CREATE TRIGGER IF NOT EXISTS trg_fees_student_same_institute_insert BEFORE INSERT ON fees
WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Fee student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_fees_student_same_institute_update BEFORE UPDATE OF student_id, institute_id ON fees
WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Fee student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_marks_refs_same_institute_insert BEFORE INSERT ON marks
WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
 OR NOT EXISTS (SELECT 1 FROM exams e WHERE e.id = NEW.exam_id AND e.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Mark student and exam must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_marks_refs_same_institute_update BEFORE UPDATE OF student_id, exam_id, institute_id ON marks
WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
 OR NOT EXISTS (SELECT 1 FROM exams e WHERE e.id = NEW.exam_id AND e.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Mark student and exam must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_hifz_student_same_institute_insert BEFORE INSERT ON hifz_progress
WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Hifz student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_hifz_student_same_institute_update BEFORE UPDATE OF student_id, institute_id ON hifz_progress
WHEN NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Hifz student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_payroll_teacher_same_institute_insert BEFORE INSERT ON payroll
WHEN NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.teacher_id AND t.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Payroll teacher must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_payroll_teacher_same_institute_update BEFORE UPDATE OF teacher_id, institute_id ON payroll
WHEN NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.teacher_id AND t.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Payroll teacher must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_form_submission_refs_same_institute_insert BEFORE INSERT ON custom_form_submissions
WHEN NOT EXISTS (SELECT 1 FROM custom_forms f WHERE f.id = NEW.form_id AND f.institute_id = NEW.institute_id)
 OR (NEW.student_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id))
BEGIN SELECT RAISE(ABORT, 'Form and student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_form_submission_refs_same_institute_update BEFORE UPDATE OF form_id, student_id, institute_id ON custom_form_submissions
WHEN NOT EXISTS (SELECT 1 FROM custom_forms f WHERE f.id = NEW.form_id AND f.institute_id = NEW.institute_id)
 OR (NEW.student_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.institute_id = NEW.institute_id))
BEGIN SELECT RAISE(ABORT, 'Form and student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_attendance_student_same_institute_insert BEFORE INSERT ON attendance
WHEN lower(NEW.target_type) = 'student' AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.target_id AND s.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Attendance student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_attendance_teacher_same_institute_insert BEFORE INSERT ON attendance
WHEN lower(NEW.target_type) IN ('teacher','staff') AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.target_id AND t.institute_id = NEW.institute_id) AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.target_id AND u.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Attendance teacher must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_attendance_student_same_institute_update BEFORE UPDATE OF target_id, target_type, institute_id ON attendance
WHEN lower(NEW.target_type) = 'student' AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.target_id AND s.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Attendance student must belong to the same institute'); END;
CREATE TRIGGER IF NOT EXISTS trg_attendance_teacher_same_institute_update BEFORE UPDATE OF target_id, target_type, institute_id ON attendance
WHEN lower(NEW.target_type) IN ('teacher','staff') AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.id = NEW.target_id AND t.institute_id = NEW.institute_id) AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.target_id AND u.institute_id = NEW.institute_id)
BEGIN SELECT RAISE(ABORT, 'Attendance teacher must belong to the same institute'); END;


-- Principal / Head of Institution Tenure History (v152)
CREATE TABLE IF NOT EXISTS principal_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL,
  principal_name TEXT NOT NULL,
  principal_title TEXT DEFAULT 'Principal',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  from_date TEXT DEFAULT '',
  to_date TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (institute_id) REFERENCES institutes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_principal_history_inst ON principal_history (institute_id, id DESC);

CREATE INDEX IF NOT EXISTS idx_institutes_parent ON institutes (parent_institute_id);

-- v188: Partner KYC, Digital Agreement & Recurring Commission Tracking
CREATE TABLE IF NOT EXISTS partners (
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
);
CREATE TABLE IF NOT EXISTS partner_commissions (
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
);
CREATE INDEX IF NOT EXISTS idx_partners_code ON partners(code);
CREATE INDEX IF NOT EXISTS idx_partner_comm_partner ON partner_commissions(partner_id, status);
CREATE INDEX IF NOT EXISTS idx_institutes_referred_by ON institutes(referred_by);
