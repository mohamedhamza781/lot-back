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

    // إحداثيات الفرع (اختيارية) - لو محدّدة، بتنستخدم للتحقق إنه مسح كود
    // QR (يلي مطبوع وثابت) صار فعلياً من داخل/قريب الفرع، مش من أي مكان
    // تاني بعد ما حدا عنده الرابط مسبقاً (شوف isWithinBranchRadius بـ
    // whatsapp.service.js). لو ما محدّدة، ما في تحقق موقع لهاد الفرع
    // (بيرجع للسلوك القديم - أي مسح صحيح للرابط يُحسب).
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