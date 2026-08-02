const mongoose = require("mongoose");

// بيمثّل "زيارة" واحدة للعميل عبر بوت الواتساب - من أول تواصل (تسجيل أو رجوع)
// لحد ما يأكد إنه خلص زيارته. بنجمّع فيها نقاط كل مرحلة (تسجيل/صورة/تقييم)
// عشان نقدر نطلع "ملخص الزيارة" بالنهاية بالضبط زي القالب المطلوب.
const botVisitSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    waId: {
      type: String,
      required: true,
    },

    status: {
      type: String,
      enum: ["active", "completed"],
      default: "active",
      index: true,
    },

    // نقاط كل مرحلة اتكسبت بهاي الزيارة تحديداً (مش الرصيد الكلي)
    signupPoints: { type: Number, default: 0 },
    visitPoints: { type: Number, default: 0 },
    mealPhotoPoints: { type: Number, default: 0 },
    ratingPoints: { type: Number, default: 0 },

    startedAt: {
      type: Date,
      default: Date.now,
    },
    endedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

botVisitSchema.index({ waId: 1, status: 1 });

module.exports = mongoose.model("BotVisit", botVisitSchema);