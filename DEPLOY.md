# تشغيل المنظومة على خادم بـ Docker

## إصدار بطاقات جليانة والتصدير (2026-12-10)

من PowerShell داخل المشروع:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\server\publish-cards.ps1
```

يرفع هذا الأمر ملفات البرنامج المحددة فقط، ويبني الصورة ثم يوقف التطبيق مؤقتًا. يحفظ نسخة من الكود وقاعدة السيرفر، ويرقي المخطط، وينظف أرقام جليانة القديمة من البيانات التشغيلية وأسماء الصور وسجل التعديلات، ويكمل التسلسلات العامة الناقصة بعد آخر رقم مستخدم، ثم يعيد التشغيل. لا ينقل بيانات الجهاز ولا يستبدل قاعدة السيرفر. تبقى النسخ الاحتياطية الخاصة في `/opt/beneficiaries-data/data/backups` للاستعادة؛ لا تمسح أثناء التنظيف.

بعد النشر: افتح TPA واختر جليانة ثم «ترقيم البطاقات». عالج المشاكل الظاهرة في المعاينة أولًا، ثم أكد الإصدار. الترقيم متتابع للموظفين ابتداء من JFZ2026100001، ومستقل عن التسلسل العام. الأب F، الأم M، الزوجة W ثم W2، الزوج H، الأبناء S1 والبنات D1 حسب ترتيب المواليد لكل جنس. تساوي سنوات الميلاد والتوائم لا يمنع الإصدار؛ التعادل في بيانات الميلاد المتاحة يحسم بالترتيب السابق. غياب الميلاد اللازم لترتيب أكثر من ابن من الجنس نفسه يبقى بحاجة للاستكمال. الأرقام الصادرة لا تتغير تلقائيًا.

ترتيب تجربة جليانة المعتمد: الموظفون أبجديًا، وداخل كل عائلة الموظف ثم الزوجة أو الزوج ثم الأب ثم الأم ثم الأبناء والبنات من الأكبر للأصغر. احتفظ بالتسلسل السابق للمطابقة والتسلسل التجريبي لملفات الصور. قبل تطبيق ذلك على الإنتاج نفّذ `deploy/server/backup-before-sort.ps1` وتحقق من المسار والنجاح؛ يأخذ قاعدة البيانات والصور كاملتين مع إيقاف مؤقت للتطبيق ثم إعادة تشغيله. لا ينفذ الفرز نفسه.

من صفحة الجهات يمكن تفعيل «إظهار للجهة». افتراضيًا لا تظهر أرقام البطاقات لحساب الجهة ولا يسمح بتصديرها. المدير والمطبعة يمكنهما رؤيتها وتصديرها. العرض والتصدير بالسنة فقط، والتاريخ الداخلي محفوظ لترتيب الأبناء.

«تصدير» يتيح Excel أو الصور أو كليهما، مع خيار تضمين البطاقة. الحزمة تحتوي `photos` و`photo-index.csv` المطابق لترتيب صفوف Excel و`missing-photos.csv` للصور الغائبة. أسماء الصور هي التسلسل العام بلاحقة النوع الفعلي؛ جمع الجهات يستخدم مجلدًا لكل جهة. المسار الافتراضي `photos/57.webp` صالح عندما يكون Excel بجانب مجلد الصور. عند إدخال مجلد مثل `D:\Print\photos` تنقل المطبعة **محتويات** مجلد `photos` إلى ذلك المجلد. بعض برامج الملفات تفرز الأسماء حسب إعداداتها؛ ملف الفهرس يحفظ ترتيب Excel صراحةً. الحد الحالي 20 ألف صف و100 ميغابايت صور للحزمة؛ استخدم فلاتر الدفعات إذا تجاوزته.

الأمر السابق يحدّث ملفات المصدر مباشرةً على السيرفر؛ قد يعيد `update.sh` لاحقًا نسخة GitHub إن لم تكن تغييرات الإصدار محفوظة فيها. احفظ ملفات البرنامج في Git وانشرها إلى الفرع قبل الرجوع إلى مسار التحديث المعتاد. لا تضف `data` أو `outputs` أو الصور إلى Git.

المنظومة حاوية مستقلة تعمل على منفذ داخلي (3100)، فيمكن وضعها بجانب أي نظام آخر
على نفس الخادم برابط مختلف، مثل `beneficiaries.example.com`.

## أول مرة

1. انسخ المشروع إلى الخادم، وضع بجانبه:
   - `data/people.json` (لنقل البيانات الحالية مرة واحدة)
   - مجلد الصور `storage/` وفيه `Cement` و`Jalyana` و`Jamarek`
2. أنشئ ملف `.env` فيه سر الجلسات:
   ```
   SESSION_SECRET=<نص عشوائي طويل، مثلا ناتج: openssl rand -hex 32>
   ```
3. ابنِ وشغّل:
   ```
   docker compose build
   docker compose run --rm beneficiaries node scripts/db-import.mjs
   docker compose run --rm beneficiaries node scripts/user-add.mjs --username tpa --name "إدارة TPA" --role tpa --password "..."
   docker compose run --rm beneficiaries node scripts/user-add.mjs --username jalyana --name "مراجع جليانة" --role entity --entity Jalyana --password "..."
   docker compose up -d
   ```
   الجهات: `Cement` و`Jalyana` و`Jamarek`. كلمة المرور 8 أحرف على الأقل.

## الرابط الخارجي (reverse proxy)

وجّه النطاق الفرعي إلى `127.0.0.1:3100` مع HTTPS. مثال Nginx:

```nginx
server {
  server_name beneficiaries.example.com;
  client_max_body_size 12m;            # رفع الصور حتى 10 ميغابايت
  location / {
    proxy_pass http://127.0.0.1:3100;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

استخدم نطاقًا فرعيًا وليس مسارًا داخل نطاق نظام آخر (مثل `example.com/beneficiaries`)،
لأن المسار الفرعي يتطلب إعادة بناء المنظومة بإعداد خاص.

## النسخ الاحتياطي

```
docker compose run --rm beneficiaries node scripts/db-backup.mjs
```
تُحفظ النسخة في `data/backups/`. انسخ مجلدي `data/` و`storage/` دوريًا خارج الخادم.

---

# التشغيل على Cloudflare Workers (الخطة المجانية)

يعمل نفس الكود على Cloudflare: البيانات في D1 (`beneficiaries-db`) والصور في KV (`PHOTOS`).
الإعداد في `wrangler.jsonc`. الرابط الحالي: https://beneficiaries.ufuq-alamal.workers.dev

## قيود الخطة المجانية
- 10 ملّي ثانية معالجة لكل طلب: الصفحات تعمل، لكن قد يظهر أحيانا خطأ 1102 مع العمليات الثقيلة.
- الصور تُحفظ كما تُرفع بلا تصغير، وحدّها 1 ميغابايت.
- الشاشة القديمة (البحث والصور والاستيراد) مخصصة للتشغيل المحلي/Docker.

## تحديث النسخة المنشورة
```
npm run cf:deploy
```

## بيانات تجربة (تمسح بيانات D1 الحالية)
```
node scripts/cf-seed.mjs --entity Jalyana --photos 10     # يطبع كلمات مرور المستخدمين
npx wrangler d1 execute beneficiaries-db --remote --file .wrangler/seed/seed.sql
npx wrangler kv bulk put .wrangler/seed/photos.json --binding PHOTOS --remote
```

## أول مرة على حساب جديد
```
npx wrangler d1 create beneficiaries-db            # ضع database_id في wrangler.jsonc
npx wrangler kv namespace create beneficiaries-photos   # ضع id في wrangler.jsonc
npx wrangler secret put SESSION_SECRET             # نص عشوائي طويل
```
