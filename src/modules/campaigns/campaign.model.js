const mongoose = require("mongoose");

// حملة تسويقية بتترسل بالواتساب لشريحة عملاء مستهدفة
const campaignSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    messageTemplate: { type: String, required: true, trim: true },

    // شروط استهداف العملاء - كلها اختيارية، بتتجمع بـ AND
    targeting: {
      minVisits: { type: Number, default: null },
      tiers: [{ type: String }], // ["gold", "platinum"]
      lastVisitBefore: { type: Date, default: null }, // "at risk" - ما زار من تاريخ معين
      favoriteProductIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
      branchId: { type: mongoose.Schema.Types.ObjectId, ref: "Branch", default: null },
      status: [{ type: String, enum: ["active", "inactive", "at_risk", "lost"] }],
    },

    scheduleType: {
      type: String,
      enum: ["immediate", "scheduled", "recurring"],
      default: "immediate",
    },
    scheduledAt: { type: Date, default: null },
    // cron expression لو recurring (مثلاً كل يوم جمعة الساعة ٤)
    recurringCron: { type: String, default: null },

    status: {
      type: String,
      enum: ["draft", "queued", "sending", "sent", "failed", "paused"],
      default: "draft",
    },

    // إحصائيات مجمّعة (بتنحدّث من جدول Message بعد الإرسال)
    stats: {
      targetedCount: { type: Number, default: 0 },
      deliveredCount: { type: Number, default: 0 },
      readCount: { type: Number, default: 0 },
      respondedCount: { type: Number, default: 0 },
      visitConversionCount: { type: Number, default: 0 }, // كم عميل زار بعد الحملة
    },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

campaignSchema.index({ businessId: 1, status: 1 });

module.exports = mongoose.model("Campaign", campaignSchema);