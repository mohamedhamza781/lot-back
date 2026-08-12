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
    imageUrl: {
      type: String,
      default: null,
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