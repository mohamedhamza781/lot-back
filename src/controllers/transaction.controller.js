const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Transaction, CustomerProfile, PointsRule, Reward } = require("../models");

// POST /api/transactions/purchase
// بتسجل عملية شراء لعميل موجود بالفعل بالمنشأة، وبتحسب نقاطه تلقائياً حسب معادلة المطعم
const recordPurchase = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId, amount, notes } = req.body;

  if (!customerId || !amount || amount <= 0) {
    throw new ApiError(400, "customerId ومبلغ الشراء (أكبر من صفر) مطلوبين");
  }

  const profile = await CustomerProfile.findOne({ customerId, establishmentId });
  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");

  const rule = await PointsRule.findOne({ establishmentId });
  const pointsEarned = rule ? rule.calculatePoints(amount) : 0;

  const transaction = await Transaction.create({
    customerId,
    establishmentId,
    type: "purchase",
    amount,
    pointsEarned,
    recordedBy: req.user?._id || null,
    notes,
  });

  profile.totalSpent += amount;
  profile.pointsBalance += pointsEarned;
  profile.totalPointsEarned += pointsEarned;
  profile.visitsCount = (profile.visitsCount || 0) + 1;
  profile.lastPurchaseAt = new Date();
  if (profile.segment === "new" || profile.segment === "at_risk") {
    profile.segment = "active";
  }
  await profile.save();

  // إعادة حساب تصنيف العميل (نشاط + حالة recency) فوراً بعد عملية الشراء
  // require متأخر (lazy) لتفادي أي مشكلة ترتيب تحميل بين الملفات
  const { classifyProfile } = require("../services/classification.service");
  await classifyProfile(profile);

  return ApiResponse(res, 201, { transaction, profile }, "تم تسجيل عملية الشراء");
});

// POST /api/transactions/redeem
// بتستبدل رصيد نقاط العميل بجائزة معينة
const redeemReward = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId, rewardId } = req.body;

  if (!customerId || !rewardId) {
    throw new ApiError(400, "customerId و rewardId مطلوبين");
  }

  const [profile, reward] = await Promise.all([
    CustomerProfile.findOne({ customerId, establishmentId }),
    Reward.findOne({ _id: rewardId, establishmentId, isActive: true }),
  ]);

  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");
  if (!reward) throw new ApiError(404, "الجائزة غير موجودة أو غير مفعّلة");
  if (profile.pointsBalance < reward.pointsCost) {
    throw new ApiError(400, "رصيد النقاط غير كافي لاستبدال هاي الجائزة");
  }

  const transaction = await Transaction.create({
    customerId,
    establishmentId,
    type: "redeem",
    rewardId,
    pointsSpent: reward.pointsCost,
    recordedBy: req.user?._id || null,
  });

  profile.pointsBalance -= reward.pointsCost;
  await profile.save();

  return ApiResponse(res, 201, { transaction, profile }, "تم استبدال الجائزة");
});

// POST /api/transactions/redeem-discount
// بتستبدل عدد نقاط معيّن (من رصيد العميل) بخصم نقدي مباشر، حسب معادلة
// الاستبدال الحالية للمنشأة (PointsRule.pointsPerCurrencyDiscount) - مثال:
// لو المعادلة "100 نقطة = خصم 1 شيكل" وبعت العميل 250 نقطة، بياخد خصم 2
// شيكل بس (Math.floor)، والـ 50 نقطة الباقية بتضل برصيده.
const redeemForDiscount = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId, points } = req.body;

  if (!customerId || !points || points <= 0) {
    throw new ApiError(400, "customerId وعدد نقاط (أكبر من صفر) مطلوبين");
  }

  const [profile, rule] = await Promise.all([
    CustomerProfile.findOne({ customerId, establishmentId }),
    PointsRule.findOne({ establishmentId }),
  ]);

  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");
  if (!rule || !rule.isActive) throw new ApiError(400, "ما في معادلة استبدال مفعّلة لهاي المنشأة حالياً");
  if (profile.pointsBalance < points) throw new ApiError(400, "رصيد النقاط غير كافي");

  const discountValue = rule.calculateDiscountValue(points);
  if (discountValue <= 0) {
    throw new ApiError(400, `لازم ${rule.pointsPerCurrencyDiscount} نقطة على الأقل عشان تاخد خصم شيكل واحد`);
  }

  // بنخصم بس النقاط يلي فعلياً بتساوي خصم (مش كل النقاط المطلوبة لو فيها كسر)
  const pointsActuallySpent = discountValue * rule.pointsPerCurrencyDiscount;

  const transaction = await Transaction.create({
    customerId,
    establishmentId,
    type: "redeem",
    amount: discountValue, // قيمة الخصم النقدي الممنوح (بالشيكل)
    pointsSpent: pointsActuallySpent,
    recordedBy: req.user?._id || null,
    notes: `استبدال ${pointsActuallySpent} نقطة بخصم ${discountValue} شيكل`,
  });

  profile.pointsBalance -= pointsActuallySpent;
  await profile.save();

  return ApiResponse(res, 201, { transaction, profile, discountValue }, "تم استبدال النقاط بخصم نقدي");
});

// GET /api/transactions   (سجل عمليات المنشأة الحالية)
const listTransactions = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId } = req.query;

  const filter = { establishmentId };
  if (customerId) filter.customerId = customerId;

  const transactions = await Transaction.find(filter)
    .populate("customerId", "name phone")
    .populate("rewardId", "name pointsCost")
    .sort({ createdAt: -1 });

  return ApiResponse(res, 200, transactions);
});

module.exports = { recordPurchase, redeemReward, redeemForDiscount, listTransactions };