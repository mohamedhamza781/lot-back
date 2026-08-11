const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { PointsRule, Coupon, CustomerProfile, Customer, Establishment } = require("../models");
const pushService = require("../services/push.service");

// GET /api/points-rule   (معادلة النقاط تبع المنشأة الحالية)
const getPointsRule = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const rule = await PointsRule.findOne({ establishmentId });
  if (!rule) throw new ApiError(404, "لا يوجد معادلة نقاط لهاي المنشأة بعد");
  return ApiResponse(res, 200, rule);
});

// بترجع كود الكوبون الفعلي المستخدم لهدية النسبة (اللي حدده صاحب المطعم،
// أو كود مولّد افتراضياً لو تركه فاضي)
function resolvePercentageCouponCode(percentageRedemption) {
  const raw = (percentageRedemption.couponCode || "").trim();
  if (raw) return raw.toUpperCase();
  return `LOYALTY${percentageRedemption.percentValue}`;
}

// 🩹 [جديد] بتضمن إنه الكوبون العام (customerId: null) المرتبط بمعادلة
// "خصم النسبة" متزامن مع آخر إعدادات محفوظة - بتنشئه أول مرة، أو بتحدّثه
// لو موجود أصلاً (نفس publicCouponId المحفوظ على المعادلة)، أو بتعطّله لو
// applyTo صار "selected" أو enabled صار false (بدون ما تحذفه - نحافظ على
// السجل التاريخي/usedCount).
async function syncPublicPercentageCoupon(rule, establishmentId) {
  const { percentageRedemption: pr } = rule;
  const shouldBePublic = pr.enabled && pr.applyTo === "all";

  if (!shouldBePublic) {
    if (pr.publicCouponId) {
      await Coupon.findByIdAndUpdate(pr.publicCouponId, { isActive: false });
    }
    return;
  }

  const code = resolvePercentageCouponCode(pr);
  const payload = {
    establishmentId,
    customerId: null,
    code,
    description: `خصم ${pr.percentValue}% لكل عميل وصل رصيده ${pr.pointsRequired} نقطة`,
    discountType: "percentage",
    discountValue: pr.percentValue,
    minPointsRequired: pr.pointsRequired,
    isActive: true,
  };

  if (pr.publicCouponId) {
    const existing = await Coupon.findById(pr.publicCouponId);
    if (existing) {
      Object.assign(existing, payload);
      await existing.save();
      return;
    }
  }

  // ما في كوبون سابق مرتبط (أول مرة أو اتحذف يدوياً) - ننشئ وحدة جديدة
  // ونربطها بالمعادلة. لو في تعارض بالكود (كوبون تاني بنفس النص موجود
  // أصلاً كعام)، منستخدمه بدل ما نفشل.
  let coupon = await Coupon.findOne({ establishmentId, code, customerId: null });
  if (coupon) {
    Object.assign(coupon, payload);
    await coupon.save();
  } else {
    coupon = await Coupon.create(payload);
  }
  rule.percentageRedemption.publicCouponId = coupon._id;
  await rule.save();
}

// PATCH /api/points-rule   (تعديل المعادلة - owner فقط)
const updatePointsRule = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { currencyPerPoint, roundingMode, isActive, pointsPerCurrencyDiscount, percentageRedemption } = req.body;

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

  if (percentageRedemption !== undefined) {
    const { enabled, pointsRequired, percentValue, couponCode, applyTo, selectedCustomerIds } = percentageRedemption;
    if (pointsRequired !== undefined && pointsRequired <= 0) {
      throw new ApiError(400, "عدد النقاط المطلوب لازم يكون أكبر من صفر");
    }
    if (percentValue !== undefined && (percentValue < 0 || percentValue > 100)) {
      throw new ApiError(400, "نسبة الخصم لازم تكون بين 0 و100");
    }
    if (applyTo !== undefined && !["all", "selected"].includes(applyTo)) {
      throw new ApiError(400, "applyTo لازم يكون all أو selected");
    }
    if (applyTo === "selected" && (!Array.isArray(selectedCustomerIds) || selectedCustomerIds.length === 0)) {
      throw new ApiError(400, "لازم تختار عميل واحد على الأقل لما applyTo يكون selected");
    }

    updates.percentageRedemption = {};
    if (enabled !== undefined) updates.percentageRedemption.enabled = enabled;
    if (pointsRequired !== undefined) updates.percentageRedemption.pointsRequired = pointsRequired;
    if (percentValue !== undefined) updates.percentageRedemption.percentValue = percentValue;
    if (couponCode !== undefined) updates.percentageRedemption.couponCode = couponCode;
    if (applyTo !== undefined) updates.percentageRedemption.applyTo = applyTo;
    if (selectedCustomerIds !== undefined) updates.percentageRedemption.selectedCustomerIds = selectedCustomerIds;
  }

  const existing = await PointsRule.findOne({ establishmentId });
  let rule;
  if (existing) {
    if (updates.percentageRedemption) {
      // دمج جزئي (مش استبدال كامل) عشان تعديل حقل واحد ما يمسح الباقي
      existing.percentageRedemption = { ...existing.percentageRedemption.toObject(), ...updates.percentageRedemption };
      delete updates.percentageRedemption;
    }
    Object.assign(existing, updates);
    rule = await existing.save();
  } else {
    rule = await PointsRule.create({ establishmentId, ...updates });
  }

  if (percentageRedemption !== undefined) {
    await syncPublicPercentageCoupon(rule, establishmentId);
  }

  return ApiResponse(res, 200, rule, "تم تحديث معادلة النقاط");
});

// GET /api/points-rule/customers   (كل عملاء المنشأة + رصيد نقاطهم + هل
// مؤهلين حالياً لهدية النسبة المئوية حسب المعادلة المحفوظة)
const listCustomersWithPoints = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const [profiles, rule] = await Promise.all([
    CustomerProfile.find({ establishmentId }).populate("customerId", "name phone").sort({ pointsBalance: -1 }),
    PointsRule.findOne({ establishmentId }),
  ]);

  const pointsRequired = rule?.percentageRedemption?.pointsRequired ?? null;

  const rows = profiles
    .filter((p) => p.customerId)
    .map((p) => ({
      customerId: p.customerId._id,
      name: p.customerId.name || null,
      phone: p.customerId.phone || null,
      pointsBalance: p.pointsBalance || 0,
      eligibleForPercentageGift: pointsRequired ? (p.pointsBalance || 0) >= pointsRequired : false,
    }));

  return ApiResponse(res, 200, rows);
});

// POST /api/points-rule/send-percentage-gift
// بتبعت هدية النسبة المئوية الآن (يدوياً)، إما لكل العملاء المؤهلين حالياً
// (target: "eligible" - نفس شرط pointsRequired)، أو لعملاء محددين صراحة
// (target: "selected" + customerIds[] - بغض النظر عن رصيدهم، هدية يدوية).
// بكل الحالتين: كوبون شخصي (customerId محدد) بنفس نص الكود المشترك، +
// إشعار Push فوري لكل عميل استلم الهدية.
const sendPercentageGift = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { target, customerIds } = req.body;

  if (!["eligible", "selected"].includes(target)) {
    throw new ApiError(400, "target لازم يكون eligible أو selected");
  }

  const rule = await PointsRule.findOne({ establishmentId });
  if (!rule || !rule.percentageRedemption?.enabled) {
    throw new ApiError(400, "لازم تفعّل معادلة خصم النسبة المئوية وتحفظها الأول");
  }
  const pr = rule.percentageRedemption;
  const code = resolvePercentageCouponCode(pr);

  let targetCustomerIds = [];
  if (target === "eligible") {
    const profiles = await CustomerProfile.find({ establishmentId, pointsBalance: { $gte: pr.pointsRequired } }).select(
      "customerId"
    );
    targetCustomerIds = profiles.map((p) => p.customerId);
  } else {
    if (!Array.isArray(customerIds) || customerIds.length === 0) {
      throw new ApiError(400, "لازم تختار عميل واحد على الأقل");
    }
    targetCustomerIds = customerIds;
  }

  if (targetCustomerIds.length === 0) {
    return ApiResponse(res, 200, { sentCount: 0 }, "ما في عملاء مؤهلين حالياً لهاي الهدية");
  }

  const establishment = await Establishment.findById(establishmentId).select("name");
  const title = `🎁 هدية جديدة من ${establishment?.name || ""}`;
  const body = `مبروك! صار عندك خصم ${pr.percentValue}% - استخدم الكود ${code}`;

  let sentCount = 0;
  for (const customerId of targetCustomerIds) {
    try {
      const couponPayload = {
        establishmentId,
        customerId,
        code,
        description: `خصم ${pr.percentValue}% - هدية نقاط`,
        discountType: "percentage",
        discountValue: pr.percentValue,
        minPointsRequired: 0, // هدية شخصية مباشرة - ما بتنعاد فلترتها بالنقاط
        isActive: true,
      };
      await Coupon.findOneAndUpdate({ establishmentId, code, customerId }, couponPayload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      });

      const customer = await Customer.findById(customerId).select("waId");
      if (customer?.waId) {
        await pushService.sendPush(customer.waId, { title, body }).catch(() => {});
      }
      sentCount += 1;
    } catch (err) {
      console.error(`pointsRule.controller: فشل إرسال هدية النسبة لعميل ${customerId}:`, err.message);
    }
  }

  return ApiResponse(res, 200, { sentCount }, `تم إرسال الهدية لـ${sentCount} عميل`);
});

module.exports = { getPointsRule, updatePointsRule, listCustomersWithPoints, sendPercentageGift };