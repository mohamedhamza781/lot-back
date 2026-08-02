const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Promotion, Establishment } = require("../models");
const pushService = require("../services/push.service");

const ALLOWED_FIELDS = [
  "title",
  "description",
  "badgeText",
  "imageUrl",
  "linkUrl",
  "order",
  "startDate",
  "endDate",
  "isActive",
];

function pickFields(body) {
  const updates = {};
  for (const field of ALLOWED_FIELDS) {
    if (body[field] !== undefined) updates[field] = body[field] === "" ? null : body[field];
  }
  return updates;
}

// POST /api/promotions
const createPromotion = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { title } = req.body;
  if (!title || !title.trim()) throw new ApiError(400, "عنوان الإعلان مطلوب");

  const promotion = await Promotion.create({
    establishmentId,
    ...pickFields(req.body),
    title: title.trim(),
  });

  // إشعار Push بثاً لكل عملاء المنشأة المشتركين بالإشعارات - بس لو
  // الإعلان مفعّل فعلياً (isActive !== false)، بدون ما نوقف إنشاء
  // الإعلان لو فشل الإرسال لأي سبب (best-effort)
  if (promotion.isActive !== false) {
    try {
      const establishment = await Establishment.findById(establishmentId).select("name");
      await pushService.sendPushToEstablishment(establishmentId, {
        title: `📢 إعلان جديد من ${establishment?.name || ""}`,
        body: promotion.description?.trim() || promotion.title,
      });
    } catch (err) {
      console.error("promotion.controller: فشل إرسال إشعار الإعلان:", err.message);
    }
  }

  return ApiResponse(res, 201, promotion, "تم إضافة الإعلان");
});

// GET /api/promotions  (كل إعلانات المنشأة - مفعّلة وغير مفعّلة - لعرضها بالداشبورد)
const listPromotions = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const promotions = await Promotion.find({ establishmentId }).sort({ order: 1, createdAt: -1 });
  return ApiResponse(res, 200, promotions);
});

// PATCH /api/promotions/:id
const updatePromotion = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const updates = pickFields(req.body);
  if (updates.title !== undefined && !String(updates.title).trim()) {
    throw new ApiError(400, "عنوان الإعلان مطلوب");
  }

  const promotion = await Promotion.findOneAndUpdate({ _id: req.params.id, establishmentId }, updates, {
    new: true,
    runValidators: true,
  });
  if (!promotion) throw new ApiError(404, "الإعلان غير موجود");

  return ApiResponse(res, 200, promotion, "تم تحديث الإعلان");
});

// DELETE /api/promotions/:id
const deletePromotion = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const promotion = await Promotion.findOneAndDelete({ _id: req.params.id, establishmentId });
  if (!promotion) throw new ApiError(404, "الإعلان غير موجود");
  return ApiResponse(res, 200, null, "تم حذف الإعلان");
});

module.exports = { createPromotion, listPromotions, updatePromotion, deletePromotion };