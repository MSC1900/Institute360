# Institute360 v86 — School, Alia & Qawmi/Hifz Madrasha Management SaaS

**Institute360** হলো বাংলাদেশের জেনারেল স্কুল, আলিয়া মাদরাসা এবং কওমি/হিফজ মাদরাসার জন্য তৈরি মাল্টি-টেন্যান্ট (Multi-Tenant) ক্লাউড SaaS সফটওয়্যার (Cloudflare Workers + D1)। এতে প্রতিটি প্রতিষ্ঠান নিজস্ব ওয়েবসাইট বা সার্ভারে আংশিকভাবে ইন্টিগ্রেট করতে পারবে, আর পূর্ণ নিয়ন্ত্রণ ও লাইসেন্স কিল-সুইচ থাকবে **Institute360**-এর হাতে।

---

## ১. নিরাপদ অ্যাকাউন্ট ও ডেমো কনফিগারেশন

Production deployment-এ কোনো default Super Admin password বা shared demo account সক্রিয় রাখা হয় না। প্রথম Super Admin তৈরি/রিসেট করতে Cloudflare Worker Secrets-এ নিচের মানগুলো দিন:

- `JWT_SECRET` — কমপক্ষে ৩২ অক্ষরের cryptographically random secret।
- `ADMIN_GATE` — Super Admin login gate; কমপক্ষে ১৬ অক্ষর। URL-এ `?admin=<ADMIN_GATE>` দিয়ে Super Admin login screen খুলুন।
- `SUPERADMIN_EMAIL` — Super Admin-এর ইমেইল।
- `SUPERADMIN_PASSWORD` — কমপক্ষে ১২ অক্ষরের শক্তিশালী password। Worker cold start-এ এই secret দিয়ে প্রথম Super Admin তৈরি হবে; আগে থেকে থাকলে email/password update হবে।
- `PAYMENT_WEBHOOK_SECRET` — আপনার payment webhook sender-এর সঙ্গে একই secret।

**Live demo ঐচ্ছিক:** `DEMO_LOGIN_ENABLED=true` কেবল তখনই দিন, যখন demo tenant-গুলোতে কোনো বাস্তব গ্রাহকের তথ্য নেই। Default হলো disabled। এটি চালু করলে `school@demo.com`, `alia@demo.com`, `qawmi@demo.com` demo accounts সক্রিয় হয়; প্রতিটির password `demo123`—তাই production customer data-সহ tenant-এ demo mode চালু করবেন না।

Cloudflare Dashboard → Workers & Pages → আপনার Worker → Settings → Variables and Secrets থেকে Secrets যোগ করুন। JWT secret তৈরি করতে Node.js terminal-এ চালাতে পারেন:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

নতুন version deploy করার আগে `JWT_SECRET`, `ADMIN_GATE`, `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` সেট করুন। JWT signing secret বদলালে পুরোনো login token invalid হবে এবং users-কে পুনরায় login করতে হবে।

---

## ২. Cloudflare Workers + D1-এ ডিপ্লয় ও ডেডিকেটেড ডোমেইন যুক্ত করা
1. `institute360_v2.zip` আনজিপ করে সব ফাইল আপনার GitHub রিপোজিটরিতে আপলোড করুন।
2. Cloudflare Dashboard → **D1 SQL Database** → `institute360-db` তৈরি করে তার **Database ID** `wrangler.jsonc`-এ বসান।
3. **Workers & Pages** থেকে GitHub রিপোজিটরি ইমপোর্ট করে **Deploy** করুন (ডাটাবেসের ১৮টি টেবিল অটোমেটিক তৈরি হয়ে যাবে)।
4. **ডেডিকেটেড ডোমেইন যুক্ত করতে (Dedicated Domain):**
   - Cloudflare Dashboard → আপনার Worker → **Settings** → **Domains & Routes** → **Add Custom Domain** → আপনার ডোমেইন (যেমন `institute360.com` বা `app.institute360.com`) লিখুন।
   - এরপর Super Admin → **Payment & Brand Settings** থেকে **Dedicated Primary Domain** ঘরে আপনার নতুন ডোমেইন (`https://app.inst360.workers.dev`) সেভ করুন। সাথে সাথে সকল স্কুলের Embed Code ও PHP Bridge অটোমেটিক আপনার নতুন ডোমেইনে আপডেট হয়ে যাবে!

---

## ৩. প্রতিটি প্রতিষ্ঠানের নিজস্ব সার্ভারে আংশিক ইন্টিগ্রেশন (Full Control by Institute360)
প্রতিটি প্রতিষ্ঠান তাদের ড্যাশবোর্ডের **Own-Server Integration (নিজস্ব সার্ভার ইন্টিগ্রেশন)** ট্যাব থেকে ৩ভাবে যুক্ত হতে পারবে:
1. **১-লাইনের Iframe Embed কোড:** WordPress, Blogger বা যেকোনো HTML ওয়েবসাইটে Live Notice Board, Online Admission Form এবং Result/Parent Portal যুক্ত করা যাবে।
2. **PHP Server Bridge (`institute360-bridge.php`):** ১ ক্লিকে ডাউনলোড করে স্কুলের নিজস্ব cPanel/VPS সার্ভারে আপলোড করলে তাদের নিজস্ব ডোমেইনেই লাইভ নোটিশ ও অনলাইন ভর্তি চলবে।
3. **Institute360-এর পূর্ণ নিয়ন্ত্রণ (Central License Kill-Switch):**
   - সব মূল ডাটাবেস, অ্যাডমিন প্যানেল ও পেমেন্ট থাকবে Institute360-এর সার্ভারে।
   - Super Admin যেকোনো সময় ১ ক্লিকে কোনো প্রতিষ্ঠানের **Integration OFF**, **API Key Rotate/Revoke**, অথবা **Suspend** করলে তাদের নিজস্ব সার্ভারের সব উইজেট ও PHP ব্রিজ তাৎক্ষণিকভাবে বন্ধ হয়ে যাবে।


## ৪. v86 Security Update

নতুন security changes, Cloudflare Secrets setup, deployment smoke test এবং এখনও pending থাকা কাজের জন্য [`SECURITY_UPGRADE_BN.md`](./SECURITY_UPGRADE_BN.md) দেখুন।


---

## ৫. Production Deployment, Backup & Rollback Strategy (v101)
1. **Pre-Deploy Verification**: Run `node --check` on `worker.js`, `public/app.js`, and `public/sw.js` and verify `wrangler.jsonc` preserves D1 binding ID `9d8bbee3-d97e-4fc8-8f8a-8c4a1b321199`.
2. **Pre-Deploy Backup**: Download a snapshot from **Super Admin → Security & Backups → Run Backup Snapshot Now** (or **Institute Settings → Download Full Backup JSON**).
3. **Zero-Downtime Rollback**:
   - **Code Rollback**: In Cloudflare Dashboard → Workers & Pages → `app` → **Deployments** → click **Rollback to previous deployment** (restores previous Worker + Assets in <5 seconds).
   - **Data Rollback**: Use **Super Admin → Security & Backups → Restore** or **Institute Settings → Restore Backup (JSON)** to recover records without overwriting active tenants.
