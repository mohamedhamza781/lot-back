const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Customer, CustomerProfile, Feedback, WhatsAppSession, MealPhoto, BotVisit, VisitFollowUp, Establishment } = require("../models");

// بيدور على عميل بنفس الرقم، أو بينشئه إذا مش موجود (الهوية موحدة عبر كل المنشآت)
async function findOrCreateCustomer({ name, phone, email }) {
  let customer = await Customer.findOne({ phone });
  if (!customer) {
    customer = await Customer.create({ name, phone, email });
  } else if (name && name.trim() && customer.name !== name.trim()) {
    // نفس الرقم موجود قبل هيك (تسجيل سابق باسم مختلف - مثلاً صاحب الرقم
    // القديم، أو غلطة كتابة، أو رقم انتقل لصاحب جديد). العميل هلق بنفسه
    // كتب اسمه الحالي أثناء التسجيل، فهاد أوثق مصدر لاسمه الحقيقي دلوقتي -
    // لازم نحدّثه، وإلا رسايل الترحيب والتأكيد بتظهر باسم قديم غلط.
    customer.name = name.trim();
    await customer.save();
  }
  return customer;
}

// بيربط العميل بمنشأة معينة (بينشئ profile إذا أول مرة يتعامل معها)
async function findOrCreateProfile({ customerId, establishmentId, source }) {
  let profile = await CustomerProfile.findOne({ customerId, establishmentId });
  if (!profile) {
    profile = await CustomerProfile.create({ customerId, establishmentId, source });
  }
  return profile;
}

// POST /api/customers   (إضافة يدوية من فورم الداشبورد - establishment_admin)
const createCustomer = asyncHandler(async (req, res) => {
  const { name, phone, email, tier, segment, points, visits } = req.body;
  if (!name || !phone) {
    throw new ApiError(400, "الاسم ورقم الهاتف مطلوبين");
  }

  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const customer = await findOrCreateCustomer({ name, phone, email });
  const profile = await findOrCreateProfile({
    customerId: customer._id,
    establishmentId,
    source: "manual_form",
  });

  if (tier !== undefined) profile.tier = tier;
  if (segment !== undefined) profile.segment = segment;
  if (points !== undefined) {
    profile.pointsBalance = Number(points) || 0;
    profile.totalPointsEarned = Number(points) || 0;
  }
  if (visits !== undefined) profile.visitsCount = Number(visits) || 0;
  await profile.save();

  return ApiResponse(res, 201, { customer, profile }, "تم إضافة العميل");
});

// PATCH /api/customers/:id   (:id هو معرّف العميل customerId - تعديل ضمن المنشأة الحالية)
const updateCustomer = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const profile = await CustomerProfile.findOne({ customerId: req.params.id, establishmentId });
  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");

  const { name, phone, email } = req.body;

  if (name !== undefined || phone !== undefined || email !== undefined) {
    const customerUpdates = {};
    if (name !== undefined) customerUpdates.name = name;
    if (phone !== undefined) customerUpdates.phone = phone;
    if (email !== undefined) customerUpdates.email = email;
    await Customer.findByIdAndUpdate(req.params.id, customerUpdates, { runValidators: true });
  }

  // ملاحظة: تصنيف العميل (activityTier/recencyStatus) بيتحسب تلقائياً
  // بـ classification.service.js بناءً على نشاطه الفعلي - ونقاطه/زياراته
  // بتتغيّر بس عن طريق أحداث حقيقية (زيارة بوت، عملية شراء، استبدال نقاط).
  // ما بنسمح بتعديلها يدوياً من هون عشان تضل هاي الأرقام معبّرة عن واقع
  // العميل الفعلي، مش رقم اختاره حد بالغلط.
  await profile.save();

  const updated = await CustomerProfile.findById(profile._id).populate("customerId", "name phone email waId");
  return ApiResponse(res, 200, updated, "تم تحديث العميل");
});

// DELETE /api/customers/:id   (بيحذف ربط العميل بهاي المنشأة فقط، مش حساب العميل العام)
const deleteCustomer = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const profile = await CustomerProfile.findOneAndDelete({ customerId: req.params.id, establishmentId });
  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");

  const customerId = req.params.id;

  // منشيل كل تاريخه المرتبط بهاي المنشأة تحديداً (صور وجبات، آراء، زيارات
  // بوت، ومتابعات مجدولة) - عشان لو رجع يتواصل، يبلش فعلياً من الصفر معنا،
  // مش يضل في بيانات قديمة يتيمة (orphaned) بدون CustomerProfile ترجعلها
  await Promise.all([
    MealPhoto.deleteMany({ customerId, establishmentId }),
    Feedback.deleteMany({ customerId, establishmentId }),
    BotVisit.deleteMany({ customerId, establishmentId }),
    VisitFollowUp.deleteMany({ customerId, establishmentId }),
  ]);

  // سجل Customer نفسه (الاسم/الرقم/معرّف الواتساب) وحالة محادثة البوت
  // (WhatsAppSession) مشتركين بين كل منشآت المنصة - نمسحهم بس لو هاي كانت
  // آخر/وحيد علاقة له بأي منشأة، عشان ما نكسر علاقته بمنشآت تانية لو
  // نفس العميل عميل عندها كمان
  const otherProfilesCount = await CustomerProfile.countDocuments({ customerId });
  if (otherProfilesCount === 0) {
    const customer = await Customer.findById(customerId);
    if (customer?.waId) {
      await WhatsAppSession.deleteOne({ waId: customer.waId });
    }
    await Customer.findByIdAndDelete(customerId);
  }

  return ApiResponse(res, 200, null, "تم حذف العميل وكل بياناته المرتبطة بهاي المنشأة");
});

// GET /api/customers   (قائمة عملاء المنشأة الحالية، مرتبين حسب الأكتر دفعاً)
const listCustomers = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const profiles = await CustomerProfile.find({ establishmentId })
    .populate("customerId", "name phone email waId")
    .sort({ totalSpent: -1 });

  return ApiResponse(res, 200, profiles);
});

// GET /api/customers/:id   (تفاصيل عميل معين ضمن المنشأة الحالية)
const getCustomer = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const profile = await CustomerProfile.findOne({
    customerId: req.params.id,
    establishmentId,
  }).populate("customerId", "name phone email waId");

  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");
  return ApiResponse(res, 200, profile);
});

// POST /api/customers/:id/message   { message }
// بيبعت رسالة استباقية للعميل من رقم البوت مباشرة (مثلاً: تأكيد استبدال
// نقاط، إشعار بمكافأة...). محتاج العميل يكون تواصل مع البوت قبل هيك عالأقل
// مرة عشان نعرف معرّف واتسابه (waId) - لو ما تواصل أبداً، منرجع خطأ واضح.
const sendWhatsAppMessage = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { message } = req.body;

  if (!message || !message.trim()) {
    throw new ApiError(400, "نص الرسالة مطلوب");
  }

  const profile = await CustomerProfile.findOne({ customerId: req.params.id, establishmentId }).populate(
    "customerId",
    "name phone waId"
  );
  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");

  const customer = profile.customerId;
  if (!customer?.phone) {
    throw new ApiError(400, "ما فينا نبعت رسالة لهاد العميل - ما عندنا رقم واتساب حقيقي إله");
  }

  // ⚠️ مقصود: منستخدم رقم التواصل اليدوي المنفصل تماماً (manualWhatsapp.service.js)،
  // مش رقم البوت (whatsapp.service.js) - عشان ما نشغّل أي منطق بوت أوتوماتيكي،
  // وعشان نقدر نوصل حتى لعملاء شات الويب (يلي waId تبعهم وهمي @webchat مش
  // رقم حقيقي أصلاً، ما بينفع يترسلّه رسالة واتساب حقيقية من قبل)
  const { sendManualMessage } = require("../services/manualWhatsapp.service");
  await sendManualMessage(establishmentId, customer.phone, message.trim());

  return ApiResponse(res, 200, null, "تم إرسال الرسالة");
});

// POST /api/customers/:id/webchat-message
// بترسل رسالة يدوية توصل للعميل بتبويب "الرسائل" بشات الويب مباشرة -
// مختلفة عن sendWhatsAppMessage فوق (يلي بيرسل عبر رقم واتساب حقيقي).
// بتشتغل بس لو العميل أصلاً عنده حساب شات ويب (waId بصيغة web_xxx@webchat) -
// عملاء واتساب الحقيقيين ما إلهم شات ويب أصلاً فما فينا نوصلهم من هون
const sendWebChatMessage = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { message } = req.body;

  if (!message || !message.trim()) {
    throw new ApiError(400, "نص الرسالة مطلوب");
  }

  // ⚠️ لازم require متأخر (جوا الدالة مش فوق بالملف) - عشان دورة الاستدعاء:
  // customer.controller يستدعي webChat.service يستدعي whatsapp.service يستدعي
  // customer.controller (findOrCreateCustomer). نفس الحل المستخدم فوق مع
  // manualWhatsapp.service بالضبط.
  const webChatService = require("../services/webChat.service");

  const profile = await CustomerProfile.findOne({ customerId: req.params.id, establishmentId }).populate(
    "customerId",
    "name phone waId"
  );
  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");

  const customer = profile.customerId;
  if (!webChatService.isValidWebChatId(customer?.waId)) {
    throw new ApiError(400, "ما فينا نبعت رسالة شات ويب لهاد العميل - ما عندوش حساب شات ويب (عميل واتساب عادي)");
  }

  const establishment = await Establishment.findById(establishmentId).select("name");

  await webChatService.sendAdminMessage({
    waId: customer.waId,
    establishmentId,
    text: message.trim(),
    establishmentName: establishment?.name,
  });

  return ApiResponse(res, 200, null, "تم إرسال الرسالة");
});

// بيدور على سبب محتمل من آراء/شكاوى العميل السابقة عن طريق البوت (Feedback)
// - بيفضّل أحدث تقييم سلبي (١-٢ من ٥) إذا موجود، وإلا بيرجع آخر رأي كتبه
// العميل حتى لو ما كان فيه رقم تقييم واضح. (نفس منطق classification.service.js)
async function findLikelyComplaintReason(customerId, establishmentId) {
  const recentFeedback = await Feedback.find({ customerId, establishmentId }).sort({ createdAt: -1 }).limit(10);
  if (recentFeedback.length === 0) return null;
  const negative = recentFeedback.find((f) => f.ratingValue !== null && f.ratingValue <= 2);
  const chosen = negative || recentFeedback[0];
  return { message: chosen.message, ratingValue: chosen.ratingValue, createdAt: chosen.createdAt };
}

// GET /api/customers/at-risk   (قائمة العملاء المعرّضين للفقد/المفقودين -
// كل واحد مع السبب المحتمل من آخر رأي/شكوى إله عبر البوت، لعرضها بديالوج
// "عملاء معرّضون للفقد" بالداشبورد)
const getAtRiskCustomers = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const profiles = await CustomerProfile.find({
    establishmentId,
    recencyStatus: { $in: ["at_risk", "lost"] },
  })
    .sort({ recencyStatus: -1, lastVisitAt: 1 }) // "lost" قبل "at_risk"، والأقدم زيارة أول
    .populate("customerId", "name phone");

  const results = await Promise.all(
    profiles.map(async (p) => {
      const reason = await findLikelyComplaintReason(p.customerId?._id, establishmentId);
      const lastVisit = p.lastVisitAt || p.lastPurchaseAt || null;
      const daysSinceLastVisit = lastVisit ? Math.floor((Date.now() - new Date(lastVisit).getTime()) / (1000 * 60 * 60 * 24)) : null;
      return {
        customerId: p.customerId?._id,
        name: p.customerId?.name || null,
        phone: p.customerId?.phone || null,
        activityTier: p.activityTier,
        recencyStatus: p.recencyStatus,
        daysSinceLastVisit,
        reason,
      };
    })
  );

  return ApiResponse(res, 200, results);
});

// GET /api/customers/frequent-visit-alerts
// عملاء بعدد زيارات متكرر بشكل غير طبيعي خلال آخر ٧ أيام - مو دليل قاطع
// على تحايل (ممكن يكون زبون دائم فعلاً)، بس مؤشر يستاهل مراجعة يدوية من
// صاحب المنشأة (خصوصاً مع كود QR ثابت مطبوع - شوف isValidQrVisit
// بـwhatsapp.service.js للحماية الأوتوماتيكية، وهاي كطبقة إضافية بشرية)
const FREQUENT_VISIT_WINDOW_DAYS = 7;
const FREQUENT_VISIT_THRESHOLD = 5; // أكتر من ٥ زيارات بأسبوع = يستاهل نظرة

const getFrequentVisitAlerts = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const since = new Date(Date.now() - FREQUENT_VISIT_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const grouped = await BotVisit.aggregate([
    {
      $match: {
        establishmentId: new (require("mongoose").Types.ObjectId)(establishmentId),
        createdAt: { $gte: since },
      },
    },
    { $group: { _id: "$customerId", visitsInWindow: { $sum: 1 }, lastVisitAt: { $max: "$createdAt" } } },
    { $match: { visitsInWindow: { $gt: FREQUENT_VISIT_THRESHOLD } } },
    { $sort: { visitsInWindow: -1 } },
  ]);

  const results = await Promise.all(
    grouped.map(async (g) => {
      const customer = await Customer.findById(g._id).select("name phone");
      return {
        customerId: g._id,
        name: customer?.name || null,
        phone: customer?.phone || null,
        visitsInWindow: g.visitsInWindow,
        windowDays: FREQUENT_VISIT_WINDOW_DAYS,
        lastVisitAt: g.lastVisitAt,
      };
    })
  );

  return ApiResponse(res, 200, results);
});

module.exports = {
  createCustomer,
  listCustomers,
  getCustomer,
  updateCustomer,
  deleteCustomer,
  sendWhatsAppMessage,
  sendWebChatMessage,
  findOrCreateCustomer,
  findOrCreateProfile,
  getAtRiskCustomers,
  getFrequentVisitAlerts,
};