const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    // شرح قصير اختياري تحت اسم الصنف بالمنيو (مكوّنات، طريقة تقديم...) -
    // مش إجباري، ممكن يضل فاضي/null لأي صنف مش محتاج توضيح
    description: {
      type: String,
      trim: true,
      default: null,
    },
    // 🩹 قديم - بيضل موجود للتوافق العكسي (صور رفعت قبل ميزة الـ٣ صور).
    // أول صورة بمصفوفة imageUrls تحته دايماً محدّثة تلقائياً لتكون نفس
    // هاد الحقل (شوف product.controller.js) عشان أي كود قديم لسا بيقرأ
    // imageUrl لحاله (مثلاً DishCard.jsx غلاف الكارد) يضل شغال بدون تعديل
    imageUrl: {
      type: String,
      default: null,
    },
    // لغاية ٣ صور لنفس الصنف - بتنعرض بديالوغ معرض الصور لما يضغط الزبون
    // على كارد الصنف بالمنيو العام (شوف DishCard.jsx + DishGalleryDialog.jsx)
    imageUrls: {
      type: [String],
      default: [],
      validate: {
        validator: (arr) => arr.length <= 3,
        message: "أقصى عدد صور للصنف الواحد هو ٣",
      },
    },
    // بيبيّن شارة "New" بالمنيو العام
    isNewItem: {
      type: Boolean,
      default: false,
    },
    // ترتيب ظهور الصنف داخل الفئة تبعه
    order: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

productSchema.index({ establishmentId: 1, categoryId: 1, order: 1 });

module.exports = mongoose.model("Product", productSchema);