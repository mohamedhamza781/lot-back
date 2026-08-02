const mongoose = require("mongoose");

// إعلان/عرض ترويجي بيظهر بالصفحة الرئيسية لمنيو المنشأة العام (/m/:slug).
// مختلف عن Coupon (كود خصم يُدخله العميل يدوياً) و Reward (يُستبدل بنقاط) —
// هاد بس "بانر" بصري (صورة + عنوان + وصف + شارة خصم اختيارية) بيتحكم فيه
// صاحب المنشأة بالكامل من داشبورده (ترتيب، تفعيل/تعطيل، مدة سريان اختيارية).
const promotionSchema = new mongoose.Schema(
  {
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: "",
    },
    // مثلاً "خصم 20%" أو "اشتري ١ واحصل على ١ مجاناً" - نص قصير يظهر كشارة فوق البطاقة
    badgeText: {
      type: String,
      trim: true,
      default: "",
    },
    // صورة الإعلان (نفس آلية رفع الصور الموجودة - /api/uploads/image)
    imageUrl: {
      type: String,
      default: null,
    },
    // رابط اختياري تفتحه البطاقة عند الضغط عليها (مثلاً رابط طلب أونلاين)
    linkUrl: {
      type: String,
      trim: true,
      default: null,
    },

    // ترتيب الظهور بالصفحة العامة (الأصغر أولاً)
    order: {
      type: Number,
      default: 0,
    },

    // مدة سريان اختيارية - لو null بلا حدود. بتسمح تجدول عرض موسمي مثلاً
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

promotionSchema.index({ establishmentId: 1, order: 1 });

// بيتأكد إذا لازم يظهر العرض هلق بالصفحة العامة (مفعّل + جوا مدة السريان لو محددة)
promotionSchema.methods.isVisibleNow = function () {
  if (!this.isActive) return false;
  const now = Date.now();
  if (this.startDate && this.startDate.getTime() > now) return false;
  if (this.endDate && this.endDate.getTime() < now) return false;
  return true;
};

module.exports = mongoose.model("Promotion", promotionSchema);