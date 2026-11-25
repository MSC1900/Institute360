# Institute360 v86 — Security Upgrade Notes (বাংলা)

এই সংস্করণে বিদ্যমান frontend, school/madrasha modules, PWA, D1 schema, subscription, payment screens, reports, integration widgets, online admission, guardian portal এবং Super Admin UI রাখা হয়েছে। পরিবর্তনগুলো মূলত backend validation, authentication, sensitive response filtering এবং deployment configuration-এ।

## এই প্যাকেজে করা পরিবর্তন

1. **JWT secret:** source-code fallback secret সরানো হয়েছে। `JWT_SECRET` না থাকলে বা ৩২ অক্ষরের কম হলে login/token-protected API fail-closed হবে। নতুন JWT-তে issuer, audience, issue time এবং ২৪ ঘণ্টার expiry যুক্ত হয়েছে। পুরোনো token নতুন issuer/audience check পাস করবে না; deploy-এর পর সবাইকে পুনরায় login করতে হবে।
2. **Super Admin:** source code-এ default Super Admin password আর seed করা হয় না। `SUPERADMIN_EMAIL` এবং `SUPERADMIN_PASSWORD` Worker secrets থেকে প্রথম Super Admin তৈরি/বিদ্যমান account-এর email ও password reset করে। Password কমপক্ষে ১২ অক্ষর।
3. **Admin gate:** `ADMIN_GATE` আর default value নেয় না। Super Admin login-এর জন্য সেটি অবশ্যই configured এবং কমপক্ষে ১৬ অক্ষরের হতে হবে।
4. **Demo accounts:** `DEMO_LOGIN_ENABLED` default-এ বন্ধ। বন্ধ থাকলে পুরোনো shared demo accounts suspend হয় এবং public demo login 503 দেয়। আলাদা demo-only data ব্যবহার করে চাইলে `DEMO_LOGIN_ENABLED=true` করা যাবে। Demo credentials হলো `school@demo.com`, `alia@demo.com`, `qawmi@demo.com` / `demo123`; এই mode কখনো customer data-সহ production tenant-এ চালু করবেন না।
5. **Demo API keys:** seeded demo institute-গুলোর API key fixed source value নয়; random value তৈরি হয়।
6. **Public portal:** guardian lookup-এ IP-level এবং lookup-level rate limit যোগ হয়েছে। Public response থেকে guardian phone, student phone, home address, DOB, blood group বাদ দেওয়া হয়েছে। Attendance response-এ internal note/selfie payload ফেরত যায় না।
7. **Widget portal:** একই ধরনের rate limit এবং student/attendance response minimization প্রয়োগ হয়েছে।
8. **Bootstrap response:** public/tenant bootstrap settings থেকে secret/token/password/API-key/private/webhook-জাতীয় key বাদ। Institute API key/SMS key কেবল Admin/Super Admin bootstrap response-এ থাকে। Teacher-এর data assigned class অনুযায়ী সীমিত; finance data লুকানো। Accountant-এর academic data সীমিত এবং student list minimised।
9. **XSS input:** staff selfie এখন JPEG/PNG Base64 data URI format এবং size limit দিয়ে validate হয়।
10. **Widget origin:** origin check prefix comparison-এর পরিবর্তে parsed URL origin equality ব্যবহার করে।
11. **Payment webhook:** unknown status আর `paid` হিসেবে ধরা হয় না। `paid` status-এর জন্য transaction ID এবং expected BDT amount match বাধ্যতামূলক। Subscription extension-এ D1 atomic batch-এর মাধ্যমে duplicate application আটকানো হয়েছে।
12. **2FA:** ভুল TOTP/recovery attempt login rate-limit counter-এ গণনা হয়।

## Cloudflare deployment-এর আগে আবশ্যক Secrets

Cloudflare Dashboard → Workers & Pages → Institute360 Worker → Settings → Variables and Secrets → Add secret:

| Secret | কী দিতে হবে |
|---|---|
| `JWT_SECRET` | Cryptographically random 48-byte বা তার বেশি secret (কমপক্ষে ৩২ character) |
| `ADMIN_GATE` | আলাদা random gate string, কমপক্ষে ১৬ character |
| `SUPERADMIN_EMAIL` | আপনার Super Admin email |
| `SUPERADMIN_PASSWORD` | শক্তিশালী password, কমপক্ষে ১২ character |
| `PAYMENT_WEBHOOK_SECRET` | আপনার webhook sender-এর সঙ্গে একই secret |

Node.js দিয়ে JWT secret তৈরি:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

`DEMO_LOGIN_ENABLED` secret নয়; Worker Variables-এ `true` দিন কেবল demo tenant চালু করতে চাইলে। Default/অনুপস্থিত value demo login বন্ধ রাখে।

**গুরুত্বপূর্ণ:** `SUPERADMIN_EMAIL` এবং `SUPERADMIN_PASSWORD` configure করলে Worker initialization-এ বিদ্যমান প্রথম Super Admin account-এর email/password সেট করা হবে। Deployment-এর আগে সঠিক মান নিশ্চিত করুন। `JWT_SECRET` বদলালে সব পুরোনো JWT invalid হবে।

## Deploy-এর পর smoke test

- [ ] Super Admin login নতুন credentials ও `ADMIN_GATE` দিয়ে সফল
- [ ] ভুল `ADMIN_GATE` দিয়ে Super Admin login ব্যর্থ
- [ ] Demo login বন্ধ থাকলে `/api/public/demo-login` 503 দেয়
- [ ] Tenant Admin login এবং dashboard load সফল
- [ ] Teacher assigned class ছাড়া অন্য class-এর student data পায় না
- [ ] Teacher finance records পায় না; নিজের payroll visibility যাচাই
- [ ] Accountant finance workflow কাজ করে এবং academic result data পায় না
- [ ] Guardian portal valid details দিয়ে কাজ করে; sensitive phone/address/DOB response-এ নেই
- [ ] Guardian lookup rate limit 429 দেয়
- [ ] Staff selfie valid JPEG/PNG-তে কাজ করে; malformed data reject হয়
- [ ] Payment webhook invalid signature, wrong amount, missing transaction ID reject করে
- [ ] Valid provider-signed webhook-এ payment status ও subscription extension ঠিক থাকে
- [ ] Online admission, library, transport, Hifz, payroll, fees, exam, result, notices, PWA এবং embed widgets regression test করা

## এখনও আলাদা করে সম্পন্ন/যাচাই করা প্রয়োজন

- SSLCommerz-এর official server-side transaction validation API-এর সঙ্গে provider-specific integration। বর্তমান custom HMAC webhook কেবল configured sender-এর signature যাচাই করে; এটি নিজে থেকে SSLCommerz-এর official validation endpoint নয়।
- Guardian portal-এ OTP/verified parent account। এই প্যাকেজে rate-limit ও response minimization হয়েছে, কিন্তু guardian phone-কে OTP দিয়ে verify করা হয়নি।
- `localStorage` token storage থেকে HttpOnly Secure SameSite cookie session-এ migration এবং CSRF protection। এটি frontend-wide change, তাই এই compatibility-focused update-এ করা হয়নি।
- পূর্ণাঙ্গ D1 backup/restore, restore drill, schema foreign keys/unique constraints এবং migration error observability।
- Live Cloudflare environment-এ penetration test, role-by-role manual QA, payment sandbox test এবং multi-tenant isolation test।

## Rollback ও নিরাপত্তা

- Deploy-এর আগে Cloudflare D1 backup নিন।
- ZIP-এর আগের v86 package আলাদা রাখুন।
- এই update deploy করার পর `JWT_SECRET`, `ADMIN_GATE`, `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` অবশ্যই configure করুন।
- পুরোনো shared demo password এবং API keys প্রকাশিত হয়ে থাকলে rotate করুন।
- বাস্তব student/guardian data নিয়ে ব্যবহার শুরুর আগে উপরের smoke test সম্পন্ন করুন।
