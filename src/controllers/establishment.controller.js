const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Establishment, PointsRule } = require("../models");
const { isReservedSlug } = require("../utils/reservedSlugs");

// بيولّد slug من الاسم (عربي أو إنجليزي)، وبيضمن إنه فريد بإضافة رقم إذا لزم
// - وكمان مش كلمة محجوزة (شوف reservedSlugs.js) لأنه صرنا نستخدم
// kajo.app/:slug مباشرة كرابط عام للمنشأة، فأي تطابق مع مسار ثابت
// بالفرونت اند (زي /login أو /admin) رح يكسر التنقل
async function generateUniqueSlug(name) {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^\u0600-\u06FFa-z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "est";

  let slug = base;
  let counter = 1;
  while ((await Establishment.exists({ slug })) || isReservedSlug(slug)) {
    counter += 1;
    slug = `${base}-${counter}`;
  }
  return slug;
}

// POST /api/establishments   (super_admin فقط)
const createEstablishment = asyncHandler(async (req, res) => {
  const { name, city, address, whatsappNumber, plan, logoUrl } = req.body;
  let { slug } = req.body;
  if (!name) {
    throw new ApiError(400, "اسم المنشأة مطلوب");
  }

  if (!slug) {
    slug = await generateUniqueSlug(name);
  } else if (isReservedSlug(slug)) {
    throw new ApiError(400, `الـ slug "${slug}" محجوز ومش متاح، اختار غيره`);
  }

  const establishment = await Establishment.create({
    name,
    slug,
    city,
    address,
    whatsappNumber,
    plan,
    logoUrl,
  });

  // كل منشأة جديدة بتاخد معادلة نقاط افتراضية، صاحب المطعم بيقدر يعدلها بعدين
  await PointsRule.create({ establishmentId: establishment._id });

  return ApiResponse(res, 201, establishment, "تم إنشاء المنشأة");
});

// GET /api/establishments   (super_admin فقط - قائمة كل المنشآت)
const listEstablishments = asyncHandler(async (req, res) => {
  const establishments = await Establishment.find().sort({ createdAt: -1 });
  return ApiResponse(res, 200, establishments);
});

// GET /api/establishments/:id
const getEstablishment = asyncHandler(async (req, res) => {
  const establishment = await Establishment.findById(req.params.id);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");
  return ApiResponse(res, 200, establishment);
});

// PATCH /api/establishments/:id
const updateEstablishment = asyncHandler(async (req, res) => {
  const allowedFields = [
    "name",
    "logoUrl",
    "menuPrimaryColor",
    "aboutText",
    "deliveryWhatsAppNumber",
    "promoText",
    "promoTextAudience",
    "promoTextCustomerIds",
    "adBannerUrl",
    "footerConfig",
    "city",
    "address",
    "whatsappNumber",
    "menuDialogConfig",
    "engagementPoints",
    "botTimings",
    "notificationSettings",
    "webChatFollowUpsPaused",
    "subscriptionStatus",
    "isActive",
    "plan",
  ];

  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }

  // صاحب المطعم مش مسموحله يعدل subscriptionStatus/isActive تبعه (هاي للسوبر أدمن بس)
  if (!req.isSuperAdmin) {
    delete updates.subscriptionStatus;
    delete updates.isActive;
  }

  const establishment = await Establishment.findByIdAndUpdate(req.params.id, updates, {
    new: true,
    runValidators: true,
  });
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  return ApiResponse(res, 200, establishment, "تم تحديث المنشأة");
});

module.exports = { createEstablishment, listEstablishments, getEstablishment, updateEstablishment };