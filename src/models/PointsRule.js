const mongoose = require("mongoose");

const pointsRuleSchema = new mongoose.Schema(
  {
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      unique: true, // معادلة واحدة فعّالة لكل منشأة
      index: true,
    },

    // كل ما صرف العميل "currencyPerPoint" بياخد نقطة وحدة
    // مثال: currencyPerPoint = 5  ->  كل 5 دنانير = نقطة
    currencyPerPoint: {
      type: Number,
      required: true,
      min: 0.01,
      default: 1,
    },

    // تقريب النقاط: لتحت (floor) أو لفوق (ceil) أو لأقرب رقم (round)
    roundingMode: {
      type: String,
      enum: ["floor", "ceil", "round"],
      default: "floor",
    },

    // === معادلة الاستبدال (تحويل النقاط لخصم نقدي مباشر) ===
    // كل ما تجمّع "pointsPerCurrencyDiscount" نقطة، بياخد العميل شيكل واحد
    // خصم فعلي - منفصلة تماماً عن معادلة الكسب (currencyPerPoint) فوق.
    // مثال: pointsPerCurrencyDiscount = 100  ->  كل 100 نقطة = خصم 1 شيكل
    pointsPerCurrencyDiscount: {
      type: Number,
      required: true,
      min: 1,
      default: 100,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    // === معادلة خصم بالنسبة المئوية (إضافية - منفصلة عن معادلة الخصم
    // النقدي pointsPerCurrencyDiscount فوق) ===
    // مثال: "كل 100 نقطة = خصم 5%". العميل يلي رصيده >= pointsRequired
    // بيصير مؤهّل تلقائياً (طالما enabled=true وapplyTo="all") للهدية -
    // بتظهر إله بتبويب "الهدايا" بشات الويب بدون أي تدخل يدوي كل مرة
    // (شوف Coupon.minPointsRequired + getAccount بـwebChat.controller.js).
    // applyTo="selected" بيلغي شرط النقاط كلياً ويحصر الهدية بعملاء معيّنين
    // صاحب المطعم اختارهم يدوياً بغض النظر عن رصيدهم.
    percentageRedemption: {
      enabled: { type: Boolean, default: false },
      // كل ما وصل رصيد العميل لهاد الحد، يصير مؤهّل للهدية
      pointsRequired: { type: Number, default: 100, min: 1 },
      // نسبة الخصم الممنوحة (0-100)
      percentValue: { type: Number, default: 5, min: 0, max: 100 },
      // كود الكوبون المشترك (نفس الكود لكل العملاء المؤهلين - شوف
      // Coupon.code + الفهرس الجديد {establishmentId, code, customerId})
      couponCode: { type: String, trim: true, uppercase: true, default: "" },
      // "all": أي عميل يوصل رصيده pointsRequired تلقائياً (تقييم حي، بدون
      // جدولة/job) | "selected": بس العملاء المحددين بـselectedCustomerIds
      applyTo: { type: String, enum: ["all", "selected"], default: "all" },
      selectedCustomerIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Customer" }],
      // معرّف الكوبون العام (customerId: null) يلي منشئ/بيتحدّث تلقائياً
      // لما applyTo="all" - محفوظ هون عشان نقدر نحدّثه أو نعطّله بدل ما
      // ننشئ كوبون جديد كل مرة تنحفظ فيها المعادلة
      publicCouponId: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", default: null },
    },
  },
  { timestamps: true }
);

// دالة مساعدة: تحسب النقاط لمبلغ معيّن حسب هاي المعادلة
pointsRuleSchema.methods.calculatePoints = function (amount) {
  if (!this.isActive || amount <= 0) return 0;
  const raw = amount / this.currencyPerPoint;
  switch (this.roundingMode) {
    case "ceil":
      return Math.ceil(raw);
    case "round":
      return Math.round(raw);
    case "floor":
    default:
      return Math.floor(raw);
  }
};

// دالة مساعدة: تحسب قيمة الخصم النقدي (بالشيكل) مقابل عدد نقاط معيّن، حسب
// معادلة الاستبدال (pointsPerCurrencyDiscount) - دايماً لتحت (floor) عشان ما
// نعطي العميل خصم أكبر من رصيده الفعلي
pointsRuleSchema.methods.calculateDiscountValue = function (points) {
  if (!points || points <= 0) return 0;
  return Math.floor(points / this.pointsPerCurrencyDiscount);
};

// دالة عكسية: كم نقطة لازم عشان تاخد خصم معيّن (بالشيكل)
pointsRuleSchema.methods.pointsNeededForDiscount = function (currencyValue) {
  if (!currencyValue || currencyValue <= 0) return 0;
  return Math.ceil(currencyValue * this.pointsPerCurrencyDiscount);
};

module.exports = mongoose.model("PointsRule", pointsRuleSchema);