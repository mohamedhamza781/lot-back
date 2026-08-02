const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { PointsRule } = require("../models");

// GET /api/points-rule   (معادلة النقاط تبع المنشأة الحالية)
const getPointsRule = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const rule = await PointsRule.findOne({ establishmentId });
  if (!rule) throw new ApiError(404, "لا يوجد معادلة نقاط لهاي المنشأة بعد");
  return ApiResponse(res, 200, rule);
});

// PATCH /api/points-rule   (تعديل المعادلة - owner فقط)
const updatePointsRule = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { currencyPerPoint, roundingMode, isActive, pointsPerCurrencyDiscount } = req.body;

  const updates = {};
  if (currencyPerPoint !== undefined) {
    if (currencyPerPoint <= 0) throw new ApiError(400, "قيمة currencyPerPoint لازم تكون أكبر من صفر");
    updates.currencyPerPoint = currencyPerPoint;
  }
  if (roundingMode !== undefined) updates.roundingMode = roundingMode;
  if (isActive !== undefined) updates.isActive = isActive;
  if (pointsPerCurrencyDiscount !== undefined) {
    if (pointsPerCurrencyDiscount <= 0) throw new ApiError(400, "قيمة pointsPerCurrencyDiscount لازم تكون أكبر من صفر");
    updates.pointsPerCurrencyDiscount = pointsPerCurrencyDiscount;
  }

  const rule = await PointsRule.findOneAndUpdate({ establishmentId }, updates, {
    new: true,
    runValidators: true,
    upsert: true, // إذا مش موجودة تنعمل أول مرة
  });

  return ApiResponse(res, 200, rule, "تم تحديث معادلة النقاط");
});

module.exports = { getPointsRule, updatePointsRule };