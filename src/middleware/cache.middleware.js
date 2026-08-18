const cacheService = require("../services/cache.service");

// TTL افتراضي لبيانات الداشبورد - قصير نسبياً (٢٠ ثانية) عشان صاحب المطعم
// يشوف أي تعديل يعمله تقريباً فوراً (وكمان عندنا invalidateRoute تحت
// بتمسح الكاش فوراً عند أي إضافة/تعديل/حذف، فالـTTL هون شبكة أمان بس
// للحالات يلي التعديل صار بمكان تاني - سوبر أدمن، سكريبت...) - بس كافي
// جداً لتخفيف الضغط عن الداتابيز لما نفس الصفحة تتفتح/تتحدّث كتير بفترة
// قصيرة (تبديل تابات، ريفرش، أكتر من مستخدم بنفس المنشأة).
const DEFAULT_TTL_SECONDS = 20;

// middleware بيلف أي GET endpoint وبيخزن نتيجته بالـ cache (Redis - شوف
// cache.service.js) بمفتاح مبني على tenant + مسار الطلب الكامل (بما فيه
// query string)، عشان كل منشأة/فلتر إله نسخة كاش منفصلة. لازم يجي *بعد*
// resolveTenant بالراوت (محتاج req.tenantId).
//
// prefix: اسم قصير مميز (مثلاً "products", "branches"...) - نفس القيمة
// لازم تنبعت لـinvalidateRoute بعدين عشان تمسح الكاش الصح.
function cacheRoute(prefix, ttlSeconds = DEFAULT_TTL_SECONDS) {
  return async (req, res, next) => {
    // لو Redis مش مضبوط أصلاً، ما في داعي نضيع وقت - cacheService.get
    // هترجع null بسرعة برضه، بس هيك أوضح ومنتجنب لف res.json بلا فايدة
    if (!cacheService.isConfigured()) return next();

    const tenantId = req.tenantId || "public";
    const cacheKey = `${prefix}:${tenantId}:${req.originalUrl}`;

    const cached = await cacheService.get(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    // منلف res.json عشان نلقط شكل الرد النهائي (ApiResponse بتستخدم
    // res.json داخلياً) ونخزنه بالكاش، بدون ما نغيّر أي controller موجود
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        cacheService.set(cacheKey, body, ttlSeconds).catch(() => {});
      }
      return originalJson(body);
    };

    next();
  };
}

// بتمسح كل مفاتيح الكاش الخاصة بمنشأة معينة تحت prefix معين (كل الصفحات/
// الفلاتر المختلفة يلي كانت متخزنة إلها) - تتنادى من الكونترولرز بعد أي
// إضافة/تعديل/حذف عشان القراءة الجاية ترجع بيانات محدثة فوراً بدل ما
// تستنى انتهاء الـTTL. بتتجاهل بهدوء لو Redis مش مضبوط.
async function invalidateRoute(prefix, tenantId) {
  if (!tenantId) return;
  await cacheService.invalidate(`${prefix}:${tenantId}:*`);
}

module.exports = { cacheRoute, invalidateRoute };