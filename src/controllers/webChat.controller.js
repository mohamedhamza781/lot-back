const QRCode = require("qrcode");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Establishment, Customer, CustomerProfile, MealPhoto, Coupon, Promotion, BotVisit } = require("../models");
const webChatService = require("../services/webChat.service");
const pushService = require("../services/push.service");
const cloudflareR2Service = require("../services/cloudflareR2.service");
const cacheService = require("../services/cache.service");
const { getActiveEstablishmentBySlug } = require("../utils/establishmentLookup");
const { getPrimaryClientOrigin } = require("../utils/clientOrigin");
const fs = require("fs/promises");

// بترفع صورة محلية (بعد ما multer حفظها وimageOptimize ضغطها) على
// Cloudflare R2 لو مضبوط، وترجع الرابط النهائي - غير هيك بترجع المسار
// المحلي القديم زي ما هو (شات الويب endpoints عمومي، فما بدنا نكسره لو
// فشل الرفع على R2 لأي سبب مؤقت)
async function resolveUploadedImageUrl(file, localUrlPath) {
  if (cloudflareR2Service.isConfigured()) {
    try {
      const cloudUrl = await cloudflareR2Service.uploadImage(file.path, "lotality/webchat");
      fs.unlink(file.path).catch(() => {});
      return cloudUrl;
    } catch (err) {
      console.error("webChat.controller: فشل الرفع على Cloudflare R2، رح نستخدم التخزين المحلي:", err.message);
    }
  }
  return localUrlPath;
}

// GET /api/web-chat/push/vapid-public-key
// المفتاح العام يلي الفرونت إند بيحتاجه عشان يشترك بإشعارات Push - نفسه
// بغض النظر عن المنشأة (مفتاح واحد لكل المنصة)
const getVapidPublicKey = asyncHandler(async (req, res) => {
  return ApiResponse(res, 200, { publicKey: pushService.getPublicKey() });
});

// GET /api/web-chat/:slug/fallback-icon.svg
// أيقونة احتياطية (مربّع بلون هوية المنشأة + أول حرف من اسمها) - بتنستخدم
// كأيقونة تثبيت PWA لما المنشأة لسا ما رفعت شعار. مهم لأنه Chrome ما بيعتبر
// الموقع "قابل للتثبيت" (وبالتالي ما بيطلق beforeinstallprompt أبداً) من
// غير أيقونات صالحة بالـmanifest - قبل هالإصلاح كان icons: [] لو ما في
// شعار، يعني زر/إشعار التثبيت ما كان يظهر أبداً لأي منشأة بلا شعار
const getFallbackIcon = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const color = establishment.menuPrimaryColor || "#0F5C47";
  const letter = (establishment.name || "؟").trim().charAt(0);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <rect width="512" height="512" fill="${color}" />
    <text x="256" y="290" font-family="'Segoe UI', 'IBM Plex Sans Arabic', Arial, sans-serif" font-size="240" font-weight="700" fill="#ffffff" text-anchor="middle">${letter}</text>
  </svg>`;

  res.set("Content-Type", "image/svg+xml");
  res.set("Cache-Control", "public, max-age=86400");
  return res.status(200).send(svg);
});

// GET /api/web-chat/:slug/manifest.json
// بيان PWA (Web App Manifest) خاص بكل منشأة لحالها - مش ملف ثابت واحد،
// لأنه المنصة multi-tenant (كل مطعم بشاته الخاص واسمه وشعاره) فما بيصح
// نستخدم manifest.json ثابت واحد لكل المنشآت. الفرونت إند بيربط هاد
// الرابط ديناميكياً حسب الـslug الحالي (شوف WebChat.jsx)
const getManifest = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const logoAbsoluteUrl = establishment.logoUrl
    ? establishment.logoUrl.startsWith("http")
      ? establishment.logoUrl
      : `${req.protocol}://${req.get("host")}${establishment.logoUrl}`
    : null;

  // ⚠️ مهم: manifest.json هاد بينجلب من أصل الباك إند (API_ORIGIN)، مش
  // أصل الفرونت إند - فلو حطينا start_url/scope كمسار نسبي ("/chat/...")،
  // المتصفح بيحلّهم بالنسبة لأصل الباك إند (غلط)، مش أصل الصفحة الفعلية،
  // وبيطلع تحذير "start_url ignored, should be same origin as document"
  // ويرفض التثبيت. لازم نبنيهم كرابط كامل بأصل الفرونت إند صراحة.
  const frontendOrigin = getPrimaryClientOrigin();

  // لازم أيقونات صالحة دايماً (192 و512 كحد أدنى) وإلا Chrome ما بيعتبر
  // الموقع قابل للتثبيت أصلاً وما بيطلق beforeinstallprompt إطلاقاً - لو
  // ما في شعار مرفوع، منستخدم أيقونة SVG احتياطية مولّدة تلقائياً (فوق)
  const iconUrl = logoAbsoluteUrl || `${req.protocol}://${req.get("host")}/api/web-chat/${establishment.slug}/fallback-icon.svg`;

  // صيغة الشعار الفعلية مش دايماً PNG (ممكن يكون JPEG/WebP/GIF - شوف
  // upload.middleware.js) - لازم نحدد النوع الصح حسب امتداد الملف
  // الحقيقي، وإلا بعض المتصفحات بترفض الأيقونة لو النوع المعلن ما يطابق
  // محتوى الملف الفعلي
  function detectImageMimeType(url) {
    const ext = (url.split("?")[0].split(".").pop() || "").toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "webp") return "image/webp";
    if (ext === "gif") return "image/gif";
    if (ext === "svg") return "image/svg+xml";
    return "image/png"; // png أو أي امتداد غير معروف - افتراضي معقول
  }
  const iconType = logoAbsoluteUrl ? detectImageMimeType(logoAbsoluteUrl) : "image/svg+xml";

  // [Change 1] chatId اختياري من الفرونت إند (بيتضاف لرابط manifest
  // لما العميل مسجّل) - لو صالح، بيندمج بـstart_url للحفاظ على الجلسة
  const webChatService = require("../services/webChat.service");
  const rawCid = req.query.cid;
  const cid = rawCid && webChatService.isValidWebChatId(rawCid) ? rawCid : null;

  // 🩹 [Change 2] لو الفرونت إند بعت qr=1 (يعني العميل عم يثبّت الاختصار
  // وهو لسا جوا نافذة "مسح QR" صالحة - شوف viaQr بـWebChat.jsx)، ندمج
  // src=qr جوا start_url كمان. هاد بيحل مشكلة آيفون: تطبيقات "إضافة للشاشة
  // الرئيسية" بتشتغل بحاوية تخزين منفصلة عن Safari، فلو العميل مسح QR
  // وثبّت وفتح الاختصار فوراً قبل ما يكمّل تسجيله من التاب الأصلي، إشارة
  // "مسح QR" المحفوظة بـSafari (sessionStorage/localStorage) ما توصل
  // للاختصار الجديد إطلاقاً - فيضل عالق برسالة "لازم تمسح رمز QR" رغم إنه
  // فعلياً مسحه قبل ثواني. بتضمين src=qr مباشرة جوا start_url الاختصار،
  // الإشارة بتوصل بغض النظر عن أي عزل تخزين.
  //
  // آمنة حتى لو ضلّت src=qr محفوظة بالاختصار للأبد بعد التسجيل: هاي
  // العلامة بتأثر بس على مسار "أول تسجيل" (completeFirstVisitRegistration
  // بـwhatsapp.service.js) - احتساب الزيارات المتكررة بعد التسجيل بيتطلب
  // حصراً مسح QR جوا الشات نفسه (_viaQrRescan، شرط منفصل تماماً)، فما في
  // أي خطر إساءة استخدام لتكرار احتساب زيارات.
  const hasQrSignal = req.query.qr === "1";

  const manifest = {
    // 🩹 [هوية فريدة] "id" هو الحقل يلي المتصفح بيستخدمه فعلياً عشان يحدد
    // "هوية" التطبيق بشكل مستقل عن "scope" - وهاد بالظبط اللي كان ناقص.
    // manifest.json تبع الداشبورد (public/manifest.json) عنده scope: "/"
    // (شامل كل الموقع، لأنه صفحات الداشبورد كلها تحت "/")، وهاد الـscope
    // بيتقاطع مع scope كل منشأة (`/chat/:slug`) لأنه "/" أوسع وبيغطّيه.
    // بدون id صريح، المتصفح (خصوصاً أندرويد/WebAPK) بياخذ start_url
    // كهوية افتراضية، وبيقدر يعتبر أي صفحة تحت scope أوسع (الداشبورد)
    // إنها "نفس التطبيق" المثبّت أصلاً - فتثبيت اختصار منشأة كان أحياناً
    // بينضاف كأيقونة جديدة على تطبيق الداشبورد المثبّت مسبقاً (نفس
    // الـname/start_url القديم تبع الداشبورد، بس بأيقونة/شعار المنشأة
    // الحالية). id فريد لكل منشأة (ومختلف عن id الداشبورد) بيخلي المتصفح
    // يعاملها كتطبيقات منفصلة كلياً بغض النظر عن تقاطع الـscope.
    id: `/chat/${establishment.slug}`,
    name: `مجتمع ${establishment.name}`,
    short_name: establishment.name,
    // [Change 1] لو الفرونت إند بعت chatId المحفوظ، ندمجه بـstart_url
    // عشان لما العميل يفتح التطبيق المثبّت (PWA) على iOS/أندرويد يشوف
    // نفس جلسته مباشرة بدون ما يُطلب منه يسجّل من جديد
    start_url: (() => {
      const base = `${frontendOrigin}/chat/${establishment.slug}`;
      const params = [];
      if (hasQrSignal) params.push("src=qr");
      if (cid) params.push(`cid=${encodeURIComponent(cid)}`);
      return params.length ? `${base}?${params.join("&")}` : base;
    })(),
    scope: `${frontendOrigin}/chat/${establishment.slug}`,
    display: "standalone",
    background_color: "#F0F2F5",
    // كان قبل مربوط بلون هوية المنشأة (menuPrimaryColor) - بيلوّن شريط
    // الحالة بالتطبيق المثبّت (standalone) بنفس لون المنشأة. اتطلب إزالته
    // (نفس الطلب لشريط المتصفح بـWebChat.jsx) - هلق ثابت أبيض
    theme_color: "#ffffff",
    dir: "rtl",
    lang: "ar",
    // 🩹 كانت الأيقونة الواحدة عندها purpose: "any maskable" مع بعض بنفس
    // القيمة - الـspec بيسمح فيها تقنياً، بس Chrome بينصح صراحة إنه ما
    // تنكتب مع بعض بنفس الوقت (تحذير بالـDevTools) لأنه شكل الأيقونة
    // الصح لـ"any" (مربع كامل) مختلف عن "maskable" (لازم safe-zone/هامش
    // داخلي عشان أندرويد يقدر يقصّها بأشكال مختلفة بدون ما يقص جزء مهم
    // منها). فصلناها لعنصرين منفصلين - نفس الرابط حالياً (أفضل من ولا
    // شي)، بس الأصح لاحقاً نولّد نسخة maskable فعلية بهامش أمان حوالي ١٠٪.
    icons: [
      { src: iconUrl, sizes: "192x192", type: iconType, purpose: "any" },
      { src: iconUrl, sizes: "512x512", type: iconType, purpose: "any" },
      { src: iconUrl, sizes: "192x192", type: iconType, purpose: "maskable" },
      { src: iconUrl, sizes: "512x512", type: iconType, purpose: "maskable" },
    ],
  };

  // 🩹 [إصلاح] بعض نسخ سفاري/WebKit بتكاش ملف الـmanifest بشكل عدواني
  // (أحياناً حتى لو تغيّر الـquery string متل cid=... هون) - فلو العميل
  // فتح الصفحة قبل ما يسجّل (منيجيب manifest بدون cid)، وبعدين سجّل
  // وحاول يثبّت الاختصار، ممكن سفاري يرجع يستخدم نسخة قديمة مخبّأة من
  // manifest.json (من أول زيارة، بدون cid) بدل ما يجيب النسخة الجديدة
  // فعلياً رغم إنه الرابط تغيّر بالـ<link> tag. منمنع أي تخزين مؤقت هون
  // (سيرفر/متصفح/أي طبقة وسيطة) صراحة عشان نضمن نسخة طازة دايماً.
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  res.set("Content-Type", "application/manifest+json");
  return res.status(200).json(manifest);
});
const subscribePush = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const { chatId, subscription } = req.body;
  if (!webChatService.isValidWebChatId(chatId)) throw new ApiError(400, "chatId غير صالح");
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new ApiError(400, "بيانات الاشتراك غير مكتملة");
  }

  await pushService.saveSubscription({
    waId: chatId,
    establishmentId: establishment._id,
    subscription,
    url: `/chat/${establishment.slug}?cid=${encodeURIComponent(chatId)}`,
  });
  return ApiResponse(res, 200, null, "تم تفعيل الإشعارات");
});

// GET /api/web-chat/:slug/info?chatId=web_xxx@webchat (chatId اختياري)
// بيانات خفيفة لصفحة الترحيب (قبل ما نفتح أي اتصال socket.io إطلاقاً) -
// الاسم، الشعار، ونص "نبذة عنا". نص العروض (promoText) بيتفلتر حسب
// الاستهداف يلي صاحب المنشأة حدده بالداشبورد: "all" بيظهر لأي زائر (حتى
// لو لسا مش مسجّل)، "selected" بيظهر بس لو الـchatId المرسل يعود لعميل
// موجود ضمن قائمة العملاء المستهدفين - غير هيك منرجّع نص فاضي
const getInfo = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  let promoText = establishment.promoText || "";
  if (promoText && establishment.promoTextAudience === "selected") {
    const { chatId } = req.query;
    let matches = false;
    if (chatId && webChatService.isValidWebChatId(chatId)) {
      const customer = await Customer.findOne({ waId: chatId }).select("_id");
      if (customer) {
        matches = (establishment.promoTextCustomerIds || []).some((id) => id.toString() === customer._id.toString());
      }
    }
    if (!matches) promoText = "";
  }

  // الإعلانات/العروض (بانرات مصوّرة) يلي صاحب المنشأة رفعها من صفحة
  // "الإعلانات والعروض" بالداشبورد - نفس المنطق بالضبط يلي بيستخدمه المنيو
  // العام (publicMenu.controller.js): مفعّلة + جوا مدة سريانها لو محددة،
  // مرتبة حسب الترتيب يلي صاحب المنشأة حدده
  const now = new Date();
  const promotionDocs = await Promotion.find({
    establishmentId: establishment._id,
    isActive: true,
    $and: [
      { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
      { $or: [{ endDate: null }, { endDate: { $gte: now } }] },
    ],
  }).sort({ order: 1, createdAt: -1 });

  const promotions = promotionDocs.map((p) => ({
    id: p._id,
    title: p.title,
    description: p.description,
    badgeText: p.badgeText,
    imageUrl: p.imageUrl,
    linkUrl: p.linkUrl,
  }));

  return ApiResponse(res, 200, {
    name: establishment.name,
    logoUrl: establishment.logoUrl,
    aboutText: establishment.aboutText || "",
    deliveryWhatsAppNumber: establishment.deliveryWhatsAppNumber || "",
    promoText,
    promotions,
    menuPrimaryColor: establishment.menuPrimaryColor,
  });
});

// GET /api/web-chat/:slug/account?chatId=web_xxx@webchat
// بترجع بيانات "حسابي" لعميل شات الويب - اسمه ورقمه، نقاطه، صور الوجبات
// يلي رفعها، وكوبوناته (الشخصية + العامة النشطة). ما في أي auth هون -
// نفس فلسفة راوتات المنيو العام، العميل بيوصلها بس بمعرفة chatId تبعه
const getAccount = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const { chatId } = req.query;
  if (!webChatService.isValidWebChatId(chatId)) throw new ApiError(400, "chatId غير صالح");

  // كاش قصير جداً (١٥ ثانية) لبيانات "حسابي" (نقاط، زيارات، صور، كوبونات).
  // مش زي كاش المنيو/إعدادات المنشأة - هاي بيانات بتتغيّر من أماكن كتير
  // ومتفرقة بالكود (بوت الواتساب، صور الوجبات، الكوبونات، التقييمات،
  // المعاملات اليدوية...)، فبدل ما نطارد كل نقطة تعديل ونمسح الكاش يدوياً
  // منها (خطر ننسى وحدة ويضل رصيد قديم معروض)، اعتمدنا TTL قصير جداً
  // كصمام أمان: يقلل الضغط عن الداتابيز لما نفس التبويب يتفتح/يترفرش كذا
  // مرة بثواني، بدون ما الفرق يبين للعميل عملياً (أقصى تأخير ١٥ ثانية)
  const ACCOUNT_CACHE_TTL_SECONDS = 15;
  const cacheKey = `account:${establishment._id}:${chatId}`;
  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse(res, 200, cached);
  }

  const customer = await Customer.findOne({ waId: chatId });
  if (!customer) {
    // لسا ما سجّل (ما بعتش اسمه/رقمه لحد هلق) - نرجّع بيانات فاضية بدل خطأ،
    // عشان الواجهة تقدر تعرض حالة "لسا ما في بيانات" بشكل طبيعي
    const emptyResponse = {
      registered: false,
      customer: null,
      profile: null,
      photos: [],
      coupons: [],
    };
    await cacheService.set(cacheKey, emptyResponse, ACCOUNT_CACHE_TTL_SECONDS);
    return ApiResponse(res, 200, emptyResponse);
  }

  const [profile, photos, coupons, lastVisit] = await Promise.all([
    CustomerProfile.findOne({ customerId: customer._id, establishmentId: establishment._id }),
    MealPhoto.find({ customerId: customer._id, establishmentId: establishment._id }).sort({ createdAt: -1 }).limit(30),
    Coupon.find({
      establishmentId: establishment._id,
      isActive: true,
      $or: [{ customerId: customer._id }, { customerId: null }],
    }).sort({ expiresAt: 1 }),
    // آخر زيارة (عبر البوت) لهاد العميل بهاد المنشأة - عشان نطلع نقاطها
    // لحالها (مجموع مراحلها: تسجيل/حضور/صورة وجبة/تقييم)، منفصلة عن
    // totalPointsEarned التراكمي على كل الزيارات
    BotVisit.findOne({ customerId: customer._id, establishmentId: establishment._id }).sort({ startedAt: -1 }).select(
      "signupPoints visitPoints mealPhotoPoints ratingPoints startedAt"
    ),
  ]);

  const lastVisitPoints = lastVisit
    ? (lastVisit.signupPoints || 0) + (lastVisit.visitPoints || 0) + (lastVisit.mealPhotoPoints || 0) + (lastVisit.ratingPoints || 0)
    : 0;

  // 🩹 [جديد] كوبونات عامة (customerId: null) ممكن تكون مربوطة بحد أدنى
  // نقاط (minPointsRequired - شوف معادلة "خصم النسبة المئوية" الديناميكية
  // بـPointsRule/pointsRule.controller.js). بنفلترها هون حسب رصيد العميل
  // الحالي - تقييم حي بكل مرة يفتح فيها تبويب "حسابي"، فلو زاد رصيده لاحقاً
  // ووصل للحد، بتظهر إله تلقائياً بدون أي تدخل يدوي. الكوبونات الشخصية
  // (customerId محدد) ما إلها هاد الشرط أصلاً (minPointsRequired: 0 دايماً
  // إلها).
  const currentPointsBalance = profile?.pointsBalance || 0;
  const visibleCoupons = coupons.filter((c) => {
    if (c.customerId) return true; // كوبون شخصي - يظهر دايماً
    return (c.minPointsRequired || 0) <= currentPointsBalance;
  });

  const accountResponse = {
    registered: true,
    customer: { name: customer.name, phone: customer.phone, avatarUrl: customer.avatarUrl || null },
    profile: profile
      ? {
          pointsBalance: profile.pointsBalance || 0,
          totalPointsEarned: profile.totalPointsEarned || 0,
          lastVisitPoints,
          visitsCount: profile.visitsCount || 0,
          tier: profile.tier,
          lastVisitAt: profile.lastVisitAt || null,
          membershipCode: profile.membershipCode || null,
        }
      : null,
    photos: photos.map((p) => ({
      id: p._id,
      imageUrl: p.imageUrl,
      mealName: p.mealName,
      pointsAwarded: p.pointsAwarded,
      createdAt: p.createdAt,
    })),
    coupons: visibleCoupons.map((c) => ({
      id: c._id,
      code: c.code,
      description: c.description,
      discountType: c.discountType,
      discountValue: c.discountValue,
      minPurchase: c.minPurchase,
      expiresAt: c.expiresAt,
      isPersonal: Boolean(c.customerId),
      isValidNow: c.isValidNow(),
      partnerName: c.partnerName || "",
      partnerAddress: c.partnerAddress || "",
    })),
  };

  await cacheService.set(cacheKey, accountResponse, ACCOUNT_CACHE_TTL_SECONDS);
  return ApiResponse(res, 200, accountResponse);
});

// GET /api/web-chat/:slug/recover?phone=0599xxxxxx
// بترجّع chatId تبع عميل موجود بمنشأة معيّنة اعتماداً على رقم هاتفه - مفيدة
// لما العميل يفتح شات الويب من متصفح/جهاز جديد (أو مسح بيانات المتصفح)
// وبالتالي فقد الـchatId المحفوظ محلياً (localStorage)، فبيقدر "يسترجع"
// حسابه القديم بدل ما ينسجل من الصفر ويضيع نقاطه وكوبوناته
const recoverAccount = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const { phone } = req.query;
  if (!phone || typeof phone !== "string" || phone.trim().length < 6) {
    throw new ApiError(400, "رقم هاتف غير صالح");
  }

  const customer = await Customer.findOne({ phone: phone.trim() });
  if (!customer) {
    // ما منرجّع 404 صريح - عشان ما نسهّل "تخمين" أرقام هواتف موجودة
    // (enumeration)، فبنرجّع نفس شكل الرد "غير موجود" بكل الحالات
    return ApiResponse(res, 200, { found: false, chatId: null });
  }

  // لازم يكون هاد العميل إله بروفايل بنفس المنشأة تحديداً - رقم الهاتف
  // لحاله مش كافي، لأنه ممكن يكون عميل بمنشأة تانية بس مش هاي
  const profile = await CustomerProfile.findOne({
    customerId: customer._id,
    establishmentId: establishment._id,
  }).select("_id");

  if (!profile) {
    return ApiResponse(res, 200, { found: false, chatId: null });
  }

  return ApiResponse(res, 200, {
    found: true,
    chatId: customer.waId,
    name: customer.name || null,
  });
});

// GET /api/web-chat/:slug/qr-code
// بترجّع صورة QR (data URL) بترمّز رابط شات الويب مع علامة "src=qr" -
// هاي العلامة هي يلي بتفرّق بين "مسح QR فعلي بالمطعم" و"فتح التطبيق
// المثبّت / رجوع لتاب قديم / رابط محفوظ بالمفضلة" (شوف isValidQrVisit
// بـwhatsapp.service.js لتفاصيل ليش هاد مهم لحساب الزيارات صح).
// العميل لازم يمسح هاد الـQR (المطبوع بالمطعم) عشان أي زيارة (الأولى أو
// المتكررة) تنحسب فعلياً بالنظام؛ فتح الشات من غيره (تطبيق مثبّت، تاب
// قديم...) بيفتح المحادثة عادي بس ما بيسجّل زيارة جديدة ولا نقاط.
const getQrCode = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const frontendOrigin = getPrimaryClientOrigin();
  const checkinUrl = `${frontendOrigin}/chat/${establishment.slug}?src=qr`;

  const qrDataUrl = await QRCode.toDataURL(checkinUrl, {
    width: 480,
    margin: 2,
    color: { dark: "#111827", light: "#FFFFFF" },
  });

  return ApiResponse(res, 200, { qrDataUrl, checkinUrl });
});

// POST /api/web-chat/:slug/photo   (form-data: image + chatId + tableNumber اختياري)
// بتستخدم لما العميل يرفع صورة الوجبة من واجهة شات الويب - بديل REST بسيط
// عن استقبال ملفات ثنائية عبر socket.io (أعقد بدون فايدة حقيقية هون)
const submitMealPhoto = asyncHandler(async (req, res) => {
  const establishment = await getActiveEstablishmentBySlug(req.params.slug);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  if (!req.file) throw new ApiError(400, "لازم ترفق صورة");

  const { chatId, tableNumber } = req.body;
  if (!chatId) throw new ApiError(400, "chatId مطلوب");

  const imageUrl = await resolveUploadedImageUrl(req.file, `/uploads/meal-photos/${req.file.filename}`);

  await webChatService.submitMealPhoto({
    chatId,
    establishmentId: establishment._id.toString(),
    imageUrl,
    tableNumber,
  });

  // منسح كاش "حسابي" فوراً عشان الصورة الجديدة (والنقاط الناتجة عنها)
  // تظهر مباشرة لو العميل رجع فتح تبويب حسابي، بدل ما يستنى TTL الـ١٥ ثانية
  await cacheService.invalidate(`account:${establishment._id}:${chatId}`);

  return ApiResponse(res, 200, { imageUrl }, "تم رفع الصورة");
});

// POST /api/web-chat/:slug/avatar   (form-data: image + chatId)
// بترفع صورة بروفايل العميل من تبويب "حسابي" - بديل عن صورة الوجبة، ما
// بتاخذ نقاط ولا بتدخل بمنطق رحلة البوت إطلاقاً، بس تحديث بسيط على العميل
const uploadAvatar = asyncHandler(async (req, res) => {
  if (!req.file) throw new ApiError(400, "لازم ترفق صورة");

  const { chatId } = req.body;
  if (!webChatService.isValidWebChatId(chatId)) throw new ApiError(400, "chatId غير صالح");

  const customer = await Customer.findOne({ waId: chatId });
  if (!customer) throw new ApiError(404, "لسا ما في حساب مسجّل لهاد الشات");

  customer.avatarUrl = await resolveUploadedImageUrl(req.file, `/uploads/meal-photos/${req.file.filename}`);
  await customer.save();

  // منسح كاش "حسابي" لكل منشآت هاد العميل (avatarUrl مشترك عبر كل
  // المنشآت - شوف Customer.js) - أبسط نمسح بنمط عام بدل ما نلف على كل
  // establishmentId يمكن يكون العميل مسجّل فيها
  await cacheService.invalidate(`account:*:${chatId}`);

  return ApiResponse(res, 200, { avatarUrl: customer.avatarUrl }, "تم تحديث صورة البروفايل");
});

module.exports = {
  submitMealPhoto,
  getAccount,
  getInfo,
  uploadAvatar,
  getVapidPublicKey,
  subscribePush,
  getManifest,
  getFallbackIcon,
  getQrCode,
  recoverAccount,
};