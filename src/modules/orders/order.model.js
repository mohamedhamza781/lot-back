const mongoose = require("mongoose");

// عنصر واحد بالأوردر - مستخرج من نص رسالة واتساب عن طريق الـ AI
const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
    // بنخزن الاسم الخام لو المنتج ما انطابق مع المنيو (نص حر من العميل)
    rawName: { type: String, trim: true, required: true },
    quantity: { type: Number, min: 1, default: 1 },
    modifications: [{ type: String, trim: true }], // مثال: "بدون سكر", "حليب لوز"
    unitPrice: { type: Number, default: 0 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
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
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: "Branch", default: null },

    // النص الأصلي يلي بعته العميل بواتساب ("بدي 2 لاتيه وكرواسون")
    rawMessage: { type: String, trim: true, required: true },

    items: [orderItemSchema],

    // حالة الأوردر بمراحل معالجة الـ AI
    status: {
      type: String,
      enum: ["pending_confirmation", "confirmed", "rejected", "cancelled", "completed"],
      default: "pending_confirmation",
    },

    totalAmount: { type: Number, default: 0 },
    pointsAwarded: { type: Number, default: 0 },

    // ثقة الـ AI باستخراج الطلب (0-1) - لو واطية منعرضها للموظف يراجعها بدل ما نأكدها أوتوماتيك
    aiConfidence: { type: Number, min: 0, max: 1, default: null },

    confirmedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

orderSchema.index({ businessId: 1, createdAt: -1 });

module.exports = mongoose.model("Order", orderSchema);
