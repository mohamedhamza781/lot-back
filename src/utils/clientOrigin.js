// 🩹 [إصلاح] CLIENT_ORIGIN صار يدعم أكتر من دومين مفصولين بفاصلة (مثلاً
// "https://kajops.com,https://www.kajops.com") - مفيد لإعدادات CORS (شوف
// app.js) يلي بتحتاج "قائمة" أصلاً. المشكلة: أماكن تانية بالكود (بناء رابط
// QR، رابط manifest.json/start_url، روابط الإحالة) كانت بتستخدم
// process.env.CLIENT_ORIGIN مباشرة وكأنه "دومين واحد" - فلما صار فيه أكتر
// من دومين، النتيجة طلعت رابط مكسور فيه الفاصلة والدومينين ملزوقين مع بعض
// حرفياً (مثلاً "https://kajops.com,https://www.kajops.com/chat/...").
//
// هاد الملف نقطة مرجعية واحدة لقراءة CLIENT_ORIGIN بشكل صح حسب الاستخدام:
//   - getPrimaryClientOrigin(): أول دومين بالقائمة بس - لبناء رابط واحد
//     (QR، manifest، إحالة...). الدومين "الأساسي" المفروض يكون هو الأول
//     المكتوب بـCLIENT_ORIGIN (بدون www عادةً).
//   - getAllowedOrigins(): القائمة كاملة كمصفوفة - لإعدادات CORS (express
//     cors أو socket.io) يلي بتحتاج تسمح لأكتر من أصل.

const DEFAULT_ORIGIN = "http://localhost:5173";

function getAllowedOrigins() {
  return (process.env.CLIENT_ORIGIN || "*")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

function getPrimaryClientOrigin() {
  const origins = getAllowedOrigins();
  const first = origins.find((o) => o !== "*");
  return first || DEFAULT_ORIGIN;
}

module.exports = { getAllowedOrigins, getPrimaryClientOrigin };