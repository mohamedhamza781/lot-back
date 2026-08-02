const mongoose = require("mongoose");

// كوبون خصم (كود ترويجي) - مختلف عن Reward (اللي بينستبدل بنقاط). الكوبون
// بينحط يدوياً/بيتشارك مع العملاء وبيطبّق خصم مباشر (نسبة أو مبلغ ثابت)،
// بدون حاجة لرصيد نقاط.
const couponSchema = new mongoose.Schema(
  {
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },

    // لو محدّد: كوبون شخصي خاص بهاد العميل بس (مش أي عميل تاني يقدر يستخدمه).
    // لو null: كوبون عام (السلوك القديم - أي عميل يقدر يستخدمه بنفس الكود)
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
      index: true,
    },

    // كود الكوبون - بيتخزن دايماً بأحرف كبيرة عشان المقارنة تكون موحّدة
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    description: { type: String, trim: true, default: "" },

    // الكوبون مش شرط يكون قابل للاستخدام بالمنشأة نفسها بس - ممكن يكون خصم
    // عند محل/مكان تاني (شريك خارجي). لو الحقلين تحت فاضيين، معناها الكوبون
    // للاستخدام بالمنشأة نفسها (السلوك الافتراضي القديم).
    partnerName: { type: String, trim: true, default: "" },
    partnerAddress: { type: String, trim: true, default: "" },

    discountType: {
      type: String,
      enum: ["percentage", "fixed"],
      required: true,
    },
    // نسبة (0-100) لو percentage، أو مبلغ ثابت بالعملة لو fixed
    discountValue: {
      type: Number,
      required: true,
      min: 0,
    },

    // أقل مبلغ شراء عشان الكوبون ينطبق (اختياري)
    minPurchase: { type: Number, default: 0, min: 0 },

    // null = بلا حد أقصى للاستخدام
    maxUses: { type: Number, default: null, min: 1 },
    usedCount: { type: Number, default: 0, min: 0 },

    // null = بلا تاريخ انتهاء
    expiresAt: { type: Date, default: null },

    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

// كود فريد بكل منشأة (نفس الكود ممكن يتكرر بمنشآت مختلفة)
couponSchema.index({ establishmentId: 1, code: 1 }, { unique: true });

// بيتأكد إذا الكوبون صالح للاستخدام هلق (مفعّل + ما انتهى + ما وصل الحد الأقصى)
couponSchema.methods.isValidNow = function () {
  if (!this.isActive) return false;
  if (this.expiresAt && this.expiresAt.getTime() < Date.now()) return false;
  if (this.maxUses !== null && this.usedCount >= this.maxUses) return false;
  return true;
};

module.exports = mongoose.model("Coupon", couponSchema);