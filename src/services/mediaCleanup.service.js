// حذف تلقائي لصور الوجبات يلي بعتها العملاء عن طريق شات الويب من Cloudflare
// R2 بعد ١٢ ساعة من رفعها - عشان نحافظ على المساحة التخزينية المجانية
// (طلب صاحب المنتج - بوت واتساب الحقيقي مش مشمول، بس شات الويب). منحتفظ
// بسجل MealPhoto نفسه بالداتابيز (النقاط، اسم الأكلة، التاريخ...) - بس
// بنمسح imageUrl (نخليه null) بعد ما نحذف الصورة فعلياً من R2، عشان ما
// يضل رابط مكسور معروض بأي مكان بالداشبورد.
//
// نفس فلسفة/نمط الجدولة الموجود أصلاً بـatRisk.service.js وclassification.service.js
const { MealPhoto } = require("../models");
const cloudflareR2Service = require("../services/cloudflareR2.service");

const CHECK_INTERVAL_MS = 30 * 60 * 1000; // كل نص ساعة كافي - مش محتاجين دقة الثانية
const PHOTO_LIFETIME_MS = 12 * 60 * 60 * 1000; // ١٢ ساعة

let intervalHandle = null;

async function cleanupExpiredWebChatPhotos() {
  // لو R2 مش مضبوط أصلاً، ما في شي نحذفه (الصور محلية أو مش موجودة أصلاً)
  if (!cloudflareR2Service.isConfigured()) return;

  const cutoff = new Date(Date.now() - PHOTO_LIFETIME_MS);

  const expiredPhotos = await MealPhoto.find({
    channel: "web_chat",
    imageDeletedAt: null,
    imageUrl: { $ne: null },
    createdAt: { $lte: cutoff },
  }).select("_id imageUrl");

  if (!expiredPhotos.length) return;

  let deletedCount = 0;
  for (const photo of expiredPhotos) {
    try {
      await cloudflareR2Service.deleteImage(photo.imageUrl);
      photo.imageUrl = null;
      photo.imageDeletedAt = new Date();
      await photo.save();
      deletedCount += 1;
    } catch (err) {
      // best-effort - لو صورة وحدة فشلت، منكمل بالباقي ونعيد نحاول عليها
      // بالدورة الجاية (لسا imageDeletedAt=null إلها)
      console.error(`media-cleanup.service: فشل حذف صورة وجبة ${photo._id}:`, err.message);
    }
  }

  if (deletedCount) {
    console.log(`media-cleanup.service: تم حذف ${deletedCount} صورة وجبة (شات ويب) من R2 بعد انتهاء ١٢ ساعة.`);
  }
}

function startMediaCleanupScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    cleanupExpiredWebChatPhotos().catch((err) => console.error("media-cleanup.service: خطأ أثناء الفحص الدوري:", err.message));
  }, CHECK_INTERVAL_MS);
  console.log(`media-cleanup scheduler: شغّال، بيفحص كل ${Math.round(CHECK_INTERVAL_MS / 60000)} دقيقة.`);
  // فحص أول فوري عند تشغيل السيرفر
  cleanupExpiredWebChatPhotos().catch((err) => console.error("media-cleanup.service: خطأ بالفحص الأولي:", err.message));
}

function stopMediaCleanupScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

module.exports = { startMediaCleanupScheduler, stopMediaCleanupScheduler, cleanupExpiredWebChatPhotos };