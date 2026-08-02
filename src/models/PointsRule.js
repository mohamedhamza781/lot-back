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