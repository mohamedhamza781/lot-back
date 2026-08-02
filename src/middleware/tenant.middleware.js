const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { Establishment } = require("../models");

// يحدد establishmentId يلي رح يشتغل عليه الطلب:
// - establishment_admin: مربوطين بمنشأة واحدة (establishmentId تبع الحساب نفسه)، ما إلهم يحددوا منشأة تانية
// - super_admin: يقدر يحدد establishmentId عن طريق query/param لأي منشأة، أو يسيبها فاضية ليشوف الكل
//
// وبنفس الوقت: بينفّذ حالة الاشتراك فعلياً - منشأة موقوفة (suspended) أو
// ملغاة (cancelled) أو غير مفعّلة (isActive=false) ما تقدر تستخدم الـ API
// إطلاقاً، حتى لو كان عندها حساب مستخدم صالح وتوكن صحيح. سوبر أدمن مستثنى
// من هاد الفحص لأنه محتاج يدير كل المنشآت بما فيها الموقوفة.
const resolveTenant = asyncHandler(async (req, res, next) => {
  if (!req.user) {
    throw new ApiError(401, "غير مصرح");
  }

  if (req.user.role === "super_admin") {
    // بياخدها من query (?establishmentId=) أو param (:establishmentId) إذا موجودة
    req.tenantId = req.query.establishmentId || req.params.establishmentId || null;
    req.isSuperAdmin = true;
    return next();
  }

  if (!req.user.establishmentId) {
    throw new ApiError(403, "حسابك غير مربوط بأي منشأة");
  }

  req.tenantId = req.user.establishmentId.toString();
  req.isSuperAdmin = false;

  const establishment = await Establishment.findById(req.tenantId).select("subscriptionStatus isActive");
  if (!establishment || !establishment.isActive) {
    throw new ApiError(403, "المنشأة غير مفعّلة، تواصل مع الدعم");
  }
  if (["suspended", "cancelled"].includes(establishment.subscriptionStatus)) {
    throw new ApiError(
      403,
      establishment.subscriptionStatus === "suspended"
        ? "الاشتراك موقوف حالياً - تواصل مع الدعم لإعادة التفعيل"
        : "الاشتراك ملغى - تواصل مع الدعم لتجديد الاشتراك"
    );
  }

  next();
});

module.exports = { resolveTenant };