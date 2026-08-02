const mongoose = require("mongoose");

// كل تفاعل مع عميل (تسجيل حضور، أوردر، رد على حملة، استفسار) بيصير "زيارة".
// هاي أغنى بكتير من visitsCount القديم اللي كان مجرد رقم متراكم بـ CustomerProfile.
const visitSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    branchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Branch",
      default: null,
    },

    type: {
      type: String,
      enum: ["check_in", "order", "campaign", "inquiry"],
      required: true,
    },

    // وين صارت الزيارة (طاولة معينة، كود QR معين) - يفيد بتحليل نقاط التلامس
    table: { type: String, trim: true, default: null },
    qrId: { type: String, trim: true, default: null },

    // مدة الجلسة/المحادثة بالثواني، ووقت أول رد من البزنس (يفيد بقياس سرعة الخدمة)
    sessionDurationSec: { type: Number, default: null },
    responseTimeSec: { type: Number, default: null },

    // مشتقات محسوبة وقت الإدخال - بتسهّل الاستعلامات التحليلية (peak hours..)
    weekday: { type: Number, min: 0, max: 6 }, // 0=الأحد
    hour: { type: Number, min: 0, max: 23 },

    relatedOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
    },
    relatedCampaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Campaign",
      default: null,
    },
  },
  { timestamps: true }
);

// نحسب weekday/hour اعتماداً على وقت الإنشاء الفعلي
visitSchema.pre("save", function (next) {
  if (this.isNew) {
    const now = new Date();
    this.weekday = now.getDay();
    this.hour = now.getHours();
  }
  next();
});

visitSchema.index({ businessId: 1, createdAt: -1 });
visitSchema.index({ customerId: 1, businessId: 1, createdAt: -1 }); // يفيد بدعم cooldown بين الزيارات

module.exports = mongoose.model("Visit", visitSchema);
