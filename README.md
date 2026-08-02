# Lotality Backend

باك اند SaaS لإدارة عملاء وولاء المطاعم — multi-tenant، كل مطعم إله منشأة (Establishment) مستقلة، وفوقهم Super Admin بيشوف ويدير كل شي.

## التشغيل

```bash
npm install
cp .env.example .env   # وعدّل القيم حسب بيئتك (خصوصاً MONGO_URI و JWT_SECRET)
npm run dev            # أو npm start
```

السيرفر بيشتغل افتراضياً على `http://localhost:5000`.

## البنية

```
src/
  config/db.js              اتصال MongoDB
  models/                   Establishment, User, Customer, CustomerProfile, PointsRule, Reward, Transaction
  controllers/               منطق كل مصدر
  routes/                    تعريف الـ endpoints
  middleware/
    auth.middleware.js       JWT + صلاحيات الأدوار
    tenant.middleware.js     عزل بيانات كل منشأة عن التانية (multi-tenancy)
    error.middleware.js      معالجة موحدة للأخطاء
```

## فكرة الـ Schema

- **Customer**: هوية العميل الموحدة عبر كل النظام (بالرقم/الواتساب) — نفس العميل ممكن يتعامل مع أكتر من مطعم.
- **CustomerProfile**: يربط كل Customer بكل Establishment تعامل معها — فيه نقاطه ومجموع دفعه ومصدره (فورم يدوي أو ديالوغ المنيو) *لهاي المنشأة تحديداً*. هيك السوبر أدمن بيعرف كل عميل تابع لمين بالضبط، وممكن يكون تابع لأكتر من مطعم بنفس الوقت.
- **PointsRule**: معادلة نقاط منفصلة لكل منشأة (كل صاحب مطعم بيحددها من الداشبورد تبعه: كل X عملة = نقطة).
- **Reward**: الجوائز/الحوافز يلي بيحددها كل مطعم تُستبدل فيها النقاط.
- **Transaction**: سجل كل عملية شراء (بتحسب النقاط تلقائياً حسب معادلة المطعم) أو استبدال نقاط بجائزة.
- **Category / Product**: منيو كل مطعم (فئات وتحتها أصناف)، كل شي مربوط بـ establishmentId.

## الأدوار (Roles)

- `super_admin`: يشوف/يدير كل المنشآت وكل العملاء عبر النظام كله.
- `establishment_admin`: صاحب/أدمن مطعم — يشوف ويدير بيانات منشأته بس (عملاء، نقاط، جوائز، منيو). مربوط بمنشأة وحدة عن طريق `establishmentId`.

## أهم الـ Endpoints

### Auth
- `POST /api/auth/login`
- `GET /api/auth/me`

### Super Admin (يتطلب role: super_admin)
- `GET /api/super-admin/customers` — كل عملاء كل المنشآت (فلترة: `establishmentId`, `source`, `minSpent`)
- `GET /api/super-admin/establishments/summary` — ملخص كل منشأة (عدد عملاء، مبيعات، نقاط)
- `POST /api/establishments` — إنشاء منشأة جديدة

### داخل داشبورد كل مطعم (owner/staff، معزول تلقائياً حسب المنشأة)
- `GET /api/customers` — عملاء المنشأة مرتبين حسب الأكتر دفعاً
- `POST /api/customers` — إضافة عميل يدوياً
- `GET /api/points-rule` / `PATCH /api/points-rule` — قراءة/تعديل معادلة النقاط
- `GET|POST|PATCH|DELETE /api/rewards` — إدارة الجوائز
- `GET|POST|PATCH|DELETE /api/categories` — إدارة فئات المنيو
- `GET|POST|PATCH|DELETE /api/products` — إدارة أصناف المنيو (فلترة: `?categoryId=`)
- `POST /api/transactions/purchase` — تسجيل عملية شراء (بتحسب النقاط تلقائياً)
- `POST /api/transactions/redeem` — استبدال نقاط بجائزة
- `GET /api/transactions` — سجل العمليات

### عام - بدون تسجيل دخول (واجهة المنيو)
- `GET /api/public/menu/:slug` — المنيو كامل (فئات + أصناف) لعرضه بواجهة المطعم العامة
- `GET /api/public/menu/:slug/dialog-config` — نص/إعدادات ديالوغ السحب على الهدية
- `POST /api/public/menu/:slug/lead` — إرسال بيانات العميل من الديالوغ (بيتسجل كـ source: menu_dialog)

### بوت واتساب
- `GET /api/whatsapp-bot/status` (super_admin) — حالة اتصال البوت + QR تسجيل الدخول لو لسا ما تصل
- `POST /api/whatsapp-bot/logout` (super_admin) — تسجيل خروج جلسة البوت الحالية
- `GET /api/whatsapp-bot/join/:establishmentId` — رابط wa.me الجاهز + QR للطباعة، خاص بمنشأة معينة

## بوت واتساب (WhatsApp Bot) — التسجيل التلقائي للعملاء

الميزة: كل منشأة عندها كود QR (بصفحة "بوت واتساب" بالداشبورد) بيوجه الزبون لمحادثة واتساب جاهزة.
لما الزبون يبعت الرسالة، بوت واحد مشترك لكل المنصة (شغال بمكتبة `whatsapp-web.js` غير الرسمية، مش
WhatsApp Cloud API من Meta) بيتعرف على المنشأة من كود جوا الرسالة، ويسجل اسم ورقم الزبون تلقائياً
بنفس جدول العملاء (source: `whatsapp_bot`)، وبيظهر مباشرة بصفحة "العملاء".

**ليش مكتبة غير رسمية ومش Meta API؟** أسرع بالإعداد وبدون تكلفة لكل محادثة أو توثيق حساب بزنس،
بس في مخاطرة (غير مضمونة) إنه واتساب يوقف الرقم لو استخدام مكثف/رسائل جماعية. مناسبة للانطلاق
السريع، وممكن تنستبدل لاحقاً بـ Cloud API الرسمي بدون ما تتغير باقي المنطق (الراوت والموديلات
وطريقة تسجيل العميل نفسها).

**كيف تشغلها:**
1. `npm install` (رح يحمّل Chromium تلقائياً عن طريق Puppeteer، حجمه حوالي 300 ميجا).
2. بملف `.env`: حط `WHATSAPP_BOT_ENABLED=true` و `WHATSAPP_BOT_NUMBER=` (رقم الواتساب يلي رح يكون البوت، بصيغة دولية بدون + ولا مسافات، مثلاً `972521234567`).
3. شغل السيرفر (`npm run dev`)، وادخل كـ super_admin على صفحة "بوت واتساب" بالفرونت، وامسح QR تسجيل الدخول بنفس الرقم من موبايلك (واتساب ← الأجهزة المرتبطة ← ربط جهاز). بعدها بتضل الجلسة محفوظة بمجلد `.wwebjs_auth/` وما بتحتاج تعيد المسح كل مرة السيرفر يشتغل.
4. كل منشأة بتلاقي QR/رابط الانضمام تبعها بصفحة "بوت واتساب" بداشبوردها، وتقدر تطبعه على الطاولات/الفواتير.

**ملاحظات:**
- السيرفر لازم يضل شغال 24/7 عشان البوت يضل متصل ويرد على الزبائن.
- لو السيرفر عندك بيئة Linux بدون مكتبات كروميوم الأساسية، ممكن تحتاج تثبت متطلبات النظام يلي بيحتاجها Puppeteer، أو تحدد `PUPPETEER_EXECUTABLE_PATH` لمسار كروم مثبت مسبقاً.
- بيئة التطوير المحلي العادية ما بتتأثر إذا `WHATSAPP_BOT_ENABLED=false` (الافتراضي) — البوت ما بيشتغل خالص.

## الخطوات الجاية (مو مبنية بعد)

- الانتقال لـ WhatsApp Cloud API الرسمي (بدل whatsapp-web.js) لو الاستخدام كبر وصار في خطر على استقرار الرقم.
- Endpoint لإنشاء أول super_admin/owner (حالياً لازم تنزرع يدوياً بقاعدة البيانات أو عن طريق script).
- تصنيف tier تلقائي (VIP/Gold...) بناءً على totalSpent، حالياً الحقل موجود بس مش بينحسب تلقائياً.
