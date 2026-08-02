const mongoose = require("mongoose");

// رد العميل على رسالة "كيف كان الأكل؟" التلقائية - نص حر، ممكن نستخرج منه
// تقييم رقمي لاحقاً (تحليل بسيط) بس منخزنه كنص خام أولاً.
const feedbackSchema = new mongoose.Schema(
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
    message: {
      type: String,
      trim: true,
      required: true,
    },
    // لو العميل بعت رقم واضح (1-5 مثلاً) منحاول نستخرجه، وإلا بيضل null
    // ويعتمد صاحب المحل على قراءة النص نفسه بالداشبورد
    ratingValue: {
      type: Number,
      default: null,
      min: 1,
      max: 5,
    },
  },
  { timestamps: true }
);

feedbackSchema.index({ establishmentId: 1, createdAt: -1 });

module.exports = mongoose.model("Feedback", feedbackSchema);
