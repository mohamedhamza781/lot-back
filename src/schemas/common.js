const { z } = require("zod");

// معرّف Mongo صالح (24 حرف hex) - بنستخدمه بدل z.string() العادي لأي حقل
// establishmentId/customerId/rewardId... عشان نمنع أي نص عشوائي يوصل
// لاستعلام قاعدة البيانات مباشرة بدون تحقق
const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "معرّف غير صالح");

// كود لون hex (#fff أو #ffffff) - مستخدم لـ menuPrimaryColor
const hexColor = z
  .string()
  .trim()
  .regex(/^#([0-9a-fA-F]{3}){1,2}$/, "كود لون غير صالح (مثال: #1f4d2b)");

// إيميل - بيتقبل فاضي/null كمان بحالات كتير الإيميل اختياري بالنظام
const optionalEmail = z
  .union([z.literal(""), z.string().trim().toLowerCase().email("إيميل غير صالح")])
  .optional()
  .nullable();

// رقم هاتف بسيط - بنسمح بأرقام ومسافات و+ و- بس (شكل عام، مش بلد محدد لأن
// المشروع دولي/عربي وأرقام الهواتف بأشكال كتير مختلفة)
const phone = z
  .string()
  .trim()
  .min(6, "رقم الهاتف قصير جداً")
  .max(25, "رقم الهاتف طويل جداً")
  .regex(/^[0-9+\-\s()]+$/, "رقم هاتف غير صالح");

module.exports = { objectId, hexColor, optionalEmail, phone };