const { Establishment } = require("../models");
const cacheService = require("../services/cache.service");

// شات الويب بينادي Establishment.findOne({slug, isActive:true}) بشكل متكرر
// جداً - كل فتحة/ريفرش للمحادثة، كل رفع صورة، كل تبويب... وبيانات المنشأة
// (الاسم، اللوغو، اللون، الإعدادات) بتتغيّر نادراً جداً مقارنة بعدد
// القراءات. TTL دقيقة وحدة كافي جداً، ومع cacheService.invalidate عند أي
// تعديل فعلي (شوف establishment.controller.js) البيانات بتضل محدثة فوراً.
const TTL_SECONDS = 60;
const keyFor = (slug) => `est:slug:${slug}`;

// بترجع نسخة plain object (lean) من المنشأة - كافية لكل استخدامات القراءة
// بشات الويب. لو محتاج تعدّل وتحفظ establishment نفسه، استخدم
// Establishment.findOne() العادي بدل هاي الدالة.
async function getActiveEstablishmentBySlug(slug) {
  const cacheKey = keyFor(slug);
  const cached = await cacheService.get(cacheKey);
  if (cached) return cached;

  const establishment = await Establishment.findOne({ slug, isActive: true }).lean();
  if (establishment) await cacheService.set(cacheKey, establishment, TTL_SECONDS);
  return establishment;
}

// تتنادى من establishment.controller.js بعد أي تحديث عشان الكاش القديم ما
// يضل معروض لشات الويب (لوغو جديد، تغيير لون، تفعيل/تعطيل المنشأة...)
async function invalidateEstablishmentSlug(slug) {
  if (slug) await cacheService.invalidate(keyFor(slug));
}

module.exports = { getActiveEstablishmentBySlug, invalidateEstablishmentSlug };