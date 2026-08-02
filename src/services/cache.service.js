// طبقة Cache اختيارية عن طريق Redis - بتشتغل بس لو REDIS_URL موجود بملف
// .env. لو مش موجود، كل الدوال هون بترجع "cache miss" دايماً بهدوء (بدون
// أخطاء)، فالنظام بيشتغل عادي (بس بدون تسريع الـcache) - نفس فلسفة
// push.service.js وcloudinary.service.js بالضبط: ميزة إضافية اختيارية،
// مش أساسية لعمل النظام.
//
// الاستخدام المقصود: تسريع endpoints عامة كتير الطلب وقليلة التغيّر (منيو
// عام، معلومات شات ويب أولية...) - مش بيانات حساسة أو بتتغيّر كل ثانية.
let client = null;
let connectFailed = false;

function getClient() {
  if (connectFailed) return null;
  if (client) return client;
  if (!process.env.REDIS_URL) return null;

  try {
    const Redis = require("ioredis");
    client = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      lazyConnect: false,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)), // بعد ٣ محاولات فاشلة، بنستسلم (مش رح نضل نحاول للأبد)
    });
    client.on("error", (err) => {
      console.error("cache.service: خطأ اتصال Redis:", err.message);
    });
  } catch (err) {
    console.error("cache.service: تعذّر تحميل ioredis:", err.message);
    connectFailed = true;
    return null;
  }
  return client;
}

// بترجع القيمة المخزّنة (متفكّكة من JSON) أو null لو مش موجودة/منتهية/Redis
// مش متاح. أي خطأ هون بيتلقّط بهدوء - الـcache تحسين أداء، مش جزء أساسي
async function get(key) {
  const c = getClient();
  if (!c) return null;
  try {
    const raw = await c.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

// بتخزن قيمة مع مدة صلاحية (بالثواني) - افتراضياً دقيقة وحدة، مناسب
// لبيانات عامة بتتغيّر مش أكتر من مرة كل شوي دقايق (منيو، معلومات منشأة)
async function set(key, value, ttlSeconds = 60) {
  const c = getClient();
  if (!c) return;
  try {
    await c.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch (err) {
    // تجاهل - فشل الكتابة بالـcache ما لازم يوقف الطلب الأساسي
  }
}

// بتمسح مفتاح معيّن (أو مجموعة مفاتيح بنمط معيّن) - مستخدمة لما بيانات
// تتغيّر فعلياً (مثلاً تحديث المنيو) عشان الـcache القديم ما يضل معروض
async function invalidate(keyPattern) {
  const c = getClient();
  if (!c) return;
  try {
    if (keyPattern.includes("*")) {
      const keys = await c.keys(keyPattern);
      if (keys.length > 0) await c.del(...keys);
    } else {
      await c.del(keyPattern);
    }
  } catch (err) {
    // تجاهل
  }
}

module.exports = { get, set, invalidate, isConfigured: () => Boolean(process.env.REDIS_URL) };