# Institute360 — Schools, Colleges, Alia & Qawmi/Hifz Madrashas Cloud SaaS

**Institute360** হলো বাংলাদেশের **স্কুল, কলেজ, কম্বাইন্ড স্কুল অ্যান্ড কলেজ, আলিয়া মাদরাসা এবং কওমি/হিফজ মাদরাসার** জন্য তৈরি আধুনিক মাল্টি-টেন্যান্ট (Multi-Tenant) ক্লাউড SaaS সফটওয়্যার (**Cloudflare Workers + D1 SQLite**, **৪০টি টেবিল**, **১৬টি Worker-managed পারফরম্যান্স ইনডেক্স**)। প্রতিটি প্রতিষ্ঠান সম্পূর্ণ আলাদা আইসোলেটেড ড্যাশবোর্ড, নিজস্ব মাইক্রোসাইট ও ওয়েবসাইট ইন্টিগ্রেশন সুবিধা পাবে, আর পুরো প্ল্যাটফর্মের সাবস্ক্রিপশন, অ্যাড-অন, নিরাপত্তা ও মেইনটেন্যান্স কন্ট্রোল থাকবে **Super Admin**-এর হাতে।

## মূল ফিচারসমূহ (Enterprise Cloud SaaS)

### ১. একাডেমিক, বোর্ড রেজিস্ট্রেশন ও স্মার্ট প্রোমোশন
- **সব ধরনের প্রতিষ্ঠান সাপোর্ট:** School, College, Combined School & College, Alia Madrasha এবং Qawmi/Hifz Madrasha (সাবস্ক্রিপশন অ্যাক্টিভ হলে ইনস্টিটিউট টাইপ অটো লক থাকে)।
- **Custom Student Data & Board Registration Forms (`/form/CODE` এবং প্রতি প্রতিষ্ঠানের শর্ট লিংক `/CODE` ও `/CODE/apply`):** SSC/Dakhil, HSC/Alim, Fazil/Degree রেডি টেমপ্লেট বা যেকোনো কাস্টম ফিল্ড (Text, Number, Date, Dropdown, Long Text, Auto-Compressed Photo) দিয়ে ফর্ম তৈরি, WhatsApp শেয়ার, লগইন ছাড়াই শিক্ষার্থীদের তথ্য জমা, ভেরিফিকেশন, **A4 Registration Sheet PDF** এবং **Excel/CSV Export**।
- **Smart Selective Class Promotion:** পরীক্ষার ফলাফল অনুযায়ী অটো Pass/Fail চেক, মেরিট সিরিয়াল অনুযায়ী নতুন রোল নম্বর, **Alumni** স্ট্যাটাস এবং **Merit & Promotion Register A4 PDF**।
- **হাজিরা ও বায়োমেট্রিক কিয়স্ক:** 2D ফেস হাজিরা, কন্টিনিউয়াস QR স্ক্যানার, জিরো-মোবাইল গেট কিয়স্ক এবং **ZKTeco Biometric Push Webhook**।
- **হিফজ ও মাদরাসা মডিউল:** সবক, সাত-সবক, আমুখতা ও পারা ট্র্যাকিং, হোমওয়ার্ক এবং হিফজ প্রগ্রেস রিপোর্ট।

### ২. বিলিং, প্রোমো কোড, পার্টনার কমিশন ও ফিচার স্টোর
- **Feature Store & Paid Add-on Marketplace:** ডাটাবেস-ড্রিভেন অ্যাড-অন স্টোর (৯টি বিল্ট-ইন অ্যাড-অন: SMS Gateway, Online Admission, Payroll, API/Custom Domain, Biometric Kiosk, +250 Students Quota, +25 Teachers Quota, White-Label Branding, Custom Student Forms)। Super Admin নতুন ফিচার স্টোরে যোগ করতে, নির্দিষ্ট ফির বিনিময়ে আনলক/রিভোক করতে, **A4 Add-on Invoice PDF** প্রিন্ট করতে এবং মেয়াদ শেষের আগে ১-ক্লিকে **WhatsApp Renewal Reminder** পাঠাতে পারবেন।
- **Package-Wise Promo Codes & Partner Commissions:** প্যাকেজ-ভিত্তিক প্রোমো কোড (`ALL / Starter / Standard / Unlimited Pro`), প্রোমোশনাল রেফারেল লিংক (`/?promo=CODE&signup=1&plan=N`), স্ট্রাইকথ্রু ডিসকাউন্ট প্রাইস + অনলাইন চার্জ ক্যালকুলেশন, পার্টনার কমিশন ট্র্যাকার, পে-আউট, **Commission Statement A4 PDF** ও **WhatsApp Receipt**।
- **অটো প্ল্যান লিমিট ও প্রোরেটেড আপগ্রেড:** ট্রায়াল কাউন্টডাউন ব্যানার, অটো স্টুডেন্ট/টিচার কোটা চেক (অ্যাড-অন কোটা বুস্টসহ) এবং প্রোরেটেড প্ল্যান আপগ্রেড।

### ৩. Super Admin কন্ট্রোল, মেইনটেন্যান্স ও সাপোর্ট
- **Live Institute Search & Privacy-Safe Profile View:** প্রতিষ্ঠানের নাম, ইউনিক কোড (`SCH101`), `INST #ID`, ফোন বা স্ট্যাটাস দিয়ে ইনস্ট্যান্ট সার্চ এবং প্রোফাইল মডাল (লোগো, যোগাযোগ, প্ল্যান/ইউসেজ, পেমেন্ট হিস্ট্রি, অ্যাক্টিভ অ্যাড-অন ও মাইক্রোসাইট লিংক)।
- **Maintenance Mode + Super Admin Test Preview:** ১ ক্লিকে সাইট মেইনটেন্যান্স মোডে লক করা যাবে (সাধারণ ভিজিটর ও প্রতিষ্ঠানগুলো ব্র্যান্ডেড মেইনটেন্যান্স পেজ দেখবে), আর শুধু Super Admin-এর ব্রাউজার থেকে নিরাপদ বাইপাস কুকির মাধ্যমে ডেমো/টেস্ট স্কুলে সব ফিচার লাইভ টেস্ট করা যাবে।
- **Global Broadcast Banner, Leads & Support Tickets:** সব প্রতিষ্ঠানের ড্যাশবোর্ডে গ্লোবাল নোটিশ ব্যানার, Demo Lead Capture Gate + **Telegram/WhatsApp Auto-Alerts**, এবং ইন-অ্যাপ **Support Ticket** সিস্টেম।

### ৪. এন্টারপ্রাইজ নিরাপত্তা ও ডেটা রিকভারি
- `HttpOnly` সেশন কুকি + CSRF টোকেন, TOTP 2FA, রোল-বেসড অ্যাক্সেস কন্ট্রোল (Admin / Manager / Teacher / Accountant)।
- **Strict Admin-Only Delete Lock + Mandatory Delete Reason** এবং **৩০ দিনের Recycle Bin** (১-ক্লিকে রিস্টোর ও Audit CSV/PDF এক্সপোর্ট)।

---

## Cloudflare Workers + D1 সেটআপ ও ডিপ্লয়মেন্ট

### ১. প্রয়োজনীয় Cloudflare Worker Secrets
**Cloudflare Dashboard → Workers & Pages → `app` → Settings → Variables and Secrets** থেকে নিচের Secrets সেট করুন:
- `JWT_SECRET` — কমপক্ষে ৩২ অক্ষরের র‍্যান্ডম সিক্রেট।
- `ADMIN_GATE` — কমপক্ষে ১৬ অক্ষরের Super Admin লগইন গেট (`/?admin=<ADMIN_GATE>`)।
- `SUPERADMIN_EMAIL` ও `SUPERADMIN_PASSWORD` (কমপক্ষে ১২ অক্ষর)।
- `PAYMENT_WEBHOOK_SECRET` — পেমেন্ট ওয়েবহুক ভেরিফিকেশন সিক্রেট।

`wrangler.jsonc`-এ D1 Database `institute360-db` (`9d8bbee3-d97e-4fc8-8f8a-8c4a1b321199`) এবং `"DEMO_LOGIN_ENABLED": "true"` (ডেমো মোডের জন্য; প্রোডাকশনে চাইলে `"false"` করতে পারবেন) কনফিগার করা আছে। আলাদা demo-only Worker-এ প্রয়োজন হলে তবেই `true` করুন; customer production database-এ demo login চালু করবেন না।

### ২. কাস্টম ডোমেইন যুক্ত করা (Zero Extra Hosting Cost)
1. Hostinger বা যেকোনো রেজিস্ট্রার থেকে শুধু ডোমেইন কিনে Cloudflare-এ Nameserver যুক্ত করুন।
2. **Cloudflare Dashboard → Workers & Pages → `app` → Settings → Domains & Routes → Add Custom Domain** এ গিয়ে আপনার ডোমেইন (যেমন `institute360.com`) যুক্ত করুন।
3. **Super Admin → Settings → Dedicated Primary Domain**-এ নতুন ডোমেইন সেভ করলেই সব এমবেড কোড, ফর্ম লিংক ও মাইক্রোসাইট অটো আপডেট হয়ে যাবে।

### ৩. প্রি-ডিপ্লয় চেক, ব্যাকআপ ও রোলব্যাক
- ডিপ্লয়ের আগে সিনট্যাক্স চেক: `node --input-type=module --check < worker.js && node --check public/app.js && node --check public/sw.js`
- আপডেটের আগে **Super Admin → Settings**-এ **Maintenance Mode ON** করুন এবং **Security & Backups** থেকে ফুল ব্যাকআপ স্ন্যাপশট নিন।
- প্রয়োজনে Cloudflare **Deployments → Rollback to previous deployment** দিয়ে ৫ সেকেন্ডের মধ্যে আগের ভার্সনে ফিরে যাওয়া যাবে।

সাপোর্ট WhatsApp: **+880 1935-149079**

## Database Integrity Hardening

Worker startup migration `integrity_hardening` cross-institute references আটকাতে fees/student, marks/student+exam, hifz/student, payroll/teacher, custom-form submission এবং attendance/student-or-teacher সম্পর্কের insert/update triggers তৈরি করে। এগুলো পুরোনো row rewrite করে না; নতুন বা পরিবর্তিত invalid reference reject করে। `schema.sql`-এও একই trigger definitions রয়েছে। Deploy-এর পরে Super Admin integrity check চালান এবং staging-এ backup/restore drill করুন।

## Large automatic backups with Cloudflare R2 (optional)

Institute360 can store compressed automatic database snapshots in Cloudflare R2 instead of placing the full payload in a D1 row. This is optional; without the binding, the existing D1-backed snapshot mode remains active and rejects snapshots that exceed its safe row-size limit.

1. Create a private R2 bucket in the same Cloudflare account.
2. In the Worker settings, add an R2 bucket binding named `BACKUP_BUCKET` and select that bucket.
3. Deploy the Worker again. No public bucket access is required; the Worker accesses objects through the binding.
4. Run **Super Admin → Backup Snapshot Now** in staging, then download the snapshot and run a restore drill.
5. Keep the same R2 binding available when downloading or restoring snapshots written to R2. The database stores only a protected object-key pointer for those snapshots.

The Worker keeps the newest 14 snapshot metadata rows and attempts to delete expired R2 objects. D1 fallback snapshot size is checked in UTF-8 bytes (not JavaScript character count). Do not remove the R2 bucket or binding while snapshots stored there are still needed. D1 and R2 backups should be tested independently before production use.
