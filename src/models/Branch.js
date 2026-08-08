const mongoose = require("mongoose");

// فرع تابع لمنشأة (Business). منشأة واحدة ممكن يكون إلها أكتر من فرع،
// كل فرع إله رقم واتساب مستقل (اختياري) وموظفين وQR خاص فيه.
const branchSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment", // Establishment = Business (نفس الموديل، الاسم القديم بالكود)
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    city: { type: String, trim: true },
    address: { type: String, trim: true },

    // 🩹 [إصلاح] كانا مفقودين من الـSchema رغم إنه الفرونت إند (صفحة الفروع)
    // والـcontroller كانوا فعلياً بيرسلوا/يستقبلوا هدول الحقلين - بدون
    // تعريفهم هون، mongoose (strict mode الافتراضي) كان يرميهم بصمت وقت
    // الحفظ، فإحداثيات أي فرع ما كانت تنحفظ أبداً بقاعدة البيانات - وبالتالي
    // فحص منع التحايل بموقع شات الويب (isWithinBranchRadius بـ
    // whatsapp.service.js) كان دايماً "معطّل" (بيرجع null) لكل فرع، حتى لو
    // صاحب المنشأة حدد موقعه صح من الداشبورد.
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },

    // رقم واتساب مخصص لهاد الفرع (اختياري - لو فاضي بيستخدم رقم المنشأة العام)
    whatsappNumber: { type: String, trim: true, default: null },
    // معرّفات Meta WhatsApp Cloud API الخاصة بهاد الفرع (لو مختلفة عن المنشأة)
    whatsappPhoneNumberId: { type: String, trim: true, default: null },

    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

branchSchema.index({ businessId: 1, isActive: 1 });

module.exports = mongoose.model("Branch", branchSchema);