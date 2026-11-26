# Institute360 v137/v138 — Security & Database Hardening Notes (বাংলা)

এই প্যাকেজে বিদ্যমান frontend, PWA, academic, finance, Hifz, guardian, admission, library, transport, payment এবং Super Admin feature অক্ষত রাখার লক্ষ্য রাখা হয়েছে। v137-এর authentication/security controls-এর সঙ্গে v138-এ database tenant-integrity এবং restore-input hardening যোগ হয়েছে।

## বর্তমান implementation

1. **JWT:** source-code fallback secret নেই। `JWT_SECRET` কমপক্ষে ৩২ character না হলে protected API fail-closed হয়। JWT issuer/audience/expiry যাচাই হয়।
2. **Session cookie + CSRF:** login response-এ HttpOnly session cookie এবং readable CSRF cookie দেওয়া হয়। Cookie-authenticated POST/PUT/PATCH/DELETE-এ `X-CSRF-Token` মিলতে হয়। Legacy Bearer-token compatibility এখনো রয়েছে; frontend cookie/CSRF cookie পাওয়া গেলে Bearer header পাঠায় না, তবে পুরোনো session-এর migration fallback রাখা হয়েছে। সম্পূর্ণ cookie-only migration এখনো করা হয়নি।
3. **Super Admin:** `ADMIN_GATE`, `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` Worker secrets থেকে দিতে হয়। Password কমপক্ষে ১২ অক্ষর।
4. **Demo login:** `wrangler.jsonc`-এ `DEMO_LOGIN_ENABLED=false`; demo mode কেবল আলাদা demo deployment-এ চালু করুন।
5. **2FA:** TOTP এবং hashed recovery codes আছে।
6. **Public data:** Guardian/student public response-এ sensitive field minimization এবং rate limiting রয়েছে। Guardian phone OTP verification এই প্যাকেজে নেই।
7. **Payment:** Custom webhook HMAC যাচাই হয়। SSLCommerz IPN-এর `val_id` official validation endpoint-এ যাচাইয়ের code আছে; live/sandbox credentials দিয়ে end-to-end পরীক্ষা এখনো করতে হবে।
8. **Backup:** Automatic D1 snapshot সব runtime table paginate করে সংগ্রহ করে; `auto_backups` নিজেকে backup করে না। Gzip compression এবং optional R2 object storage রয়েছে। D1 fallback payload UTF-8 byte size দিয়ে 1.9 MB safety limit পরীক্ষা করে। সর্বশেষ ১৪টি snapshot রাখা হয়।
9. **Super Admin restore:** Snapshot format check, table allowlist/actual-schema check, malformed row skip এবং 100,000-row cap রয়েছে। Restore insert-ignore/merge semantics ব্যবহার করে; existing conflicting row overwrite করে না। Dependency table আগে restore হয়।
10. **Tenant restore:** Version 2 tenant backup এবং exact institute code match বাধ্যতামূলক। Restore 50,000-row safety limit মানে এবং D1 batch ব্যবহার করে। পুরোনো/unidentified backup আগে fresh export দিয়ে প্রতিস্থাপন করুন।
11. **Cross-tenant relational integrity (v138):** fees→student, marks→student+exam, hifz_progress→student, payroll→teacher, custom_form_submissions→form+optional student এবং attendance→student/teacher সম্পর্কের insert/update triggers যোগ হয়েছে। Existing legacy rows rewrite বা delete করা হয় না।
12. **Schema:** `schema.sql`-এ ৩৯টি table, Worker-এর ১৬টি managed index এবং tenant-integrity triggers আছে। SQL file-এ legacy compatibility-র জন্য আরও কিছু অতিরিক্ত index থাকতে পারে।

## Cloudflare secrets / variables

Cloudflare Dashboard → Workers & Pages → Worker → Settings → Variables and Secrets-এ configure করুন:

| Name | Requirement |
|---|---|
| `JWT_SECRET` | Random secret, কমপক্ষে ৩২ character |
| `ADMIN_GATE` | আলাদা random gate, কমপক্ষে ১৬ character |
| `SUPERADMIN_EMAIL` | Super Admin email |
| `SUPERADMIN_PASSWORD` | Strong password, কমপক্ষে ১২ character |
| `PAYMENT_WEBHOOK_SECRET` | HMAC webhook sender-এর shared secret (যদি custom webhook ব্যবহৃত হয়) |
| `SSLCOMMERZ_STORE_ID` | SSLCommerz merchant store ID (যদি SSLCommerz ব্যবহৃত হয়) |
| `SSLCOMMERZ_STORE_PASS` | SSLCommerz merchant password (secret) |
| `SSLCOMMERZ_SANDBOX` | Sandbox-এ `1`; production-এ unset/`0` |

R2 বড় backup চাইলে private bucket তৈরি করে Worker R2 binding-এর নাম `BACKUP_BUCKET` দিন। Bucket access public করবেন না।

## Local/static validation performed

- `node --check worker.js` — PASS
- `node --check public/app.js` — PASS
- `node --check public/sw.js` — PASS
- SQLite `schema.sql` execution — PASS
- Same-institute fees/marks/hifz/payroll inserts — PASS
- Cross-institute fees/marks/payroll inserts blocked — PASS
- Worker-managed index coverage in schema.sql — 16/16 PASS
- Restore payload format, tenant identity and row-limit guards — static check PASS

## Known limitations — সরাসরি code change দিয়ে সম্পূর্ণ করা নিরাপদ নয়

1. **Live Cloudflare D1/R2 drill:** বাস্তব account/binding ছাড়া backup object upload, download, restore এবং deployed Worker পরীক্ষা করা যায়নি।
2. **SSLCommerz sandbox:** merchant credentials ও sandbox transaction ছাড়া provider response যাচাই করা যায়নি।
3. **Full browser regression:** Super Admin, Admin, Teacher, Accountant, Guardian এবং public workflows-এর live test accounts প্রয়োজন।
4. **CSP inline handlers:** `public/index.html` এবং `public/app.js`-এ বহু inline event handler আছে; তাই `script-src-attr 'unsafe-inline'` এখনো প্রয়োজন। CSP শক্ত করতে হলে সব inline handler-কে event delegation-এ refactor করে browser regression করতে হবে।
5. **Cookie-only auth:** legacy Bearer token compatibility/localStorage token flow এখনো রয়েছে; এক ধাপে বাদ দিলে পুরোনো login/demo flow ভাঙতে পারে।
6. **Legacy data audit:** triggers নতুন/পরিবর্তিত invalid relationship আটকায়, কিন্তু পুরোনো orphan rows স্বয়ংক্রিয়ভাবে মুছে বা repair করে না। Deploy-এর পর integrity check এবং orphan report পর্যালোচনা করুন।
7. **Large tenant exports:** Tenant JSON export এখনও response-body based; অত্যন্ত বড় প্রতিষ্ঠানের জন্য paginated/chunked export/import UX আলাদা করে দরকার।

## Deploy procedure

1. Production-এর আগে D1 native backup নিন।
2. Staging Worker + আলাদা staging D1-এ deploy করুন।
3. Migration `v138_integrity_hardening` সফল হয়েছে নিশ্চিত করুন।
4. Cross-institute reference insert reject হচ্ছে পরীক্ষা করুন।
5. Snapshot → download → restore drill চালান; R2 ব্যবহার করলে একই bucket binding রাখুন।
6. SSLCommerz sandbox success/fail/cancel/duplicate callback পরীক্ষা করুন।
7. সব role ও module-এর browser regression শেষে production deploy করুন।

**গুরুত্বপূর্ণ:** এই ZIP-এর local/static checks PASS; live Cloudflare, R2, SSLCommerz এবং browser regression PASS দাবি করা হচ্ছে না।
