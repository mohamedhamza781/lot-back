const mongoose = require("mongoose");

// صورة وجبة بعتها العميل عن طريق بوت الواتساب - مقابلها نقاط تلقائية (تشجيعية،
// مش مرتبطة بمبلغ مالي، فما في داعي مراجعة يدوية زي الفواتير سابقاً).
const mealPhotoSchema = new mongoose.Schema(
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
    botVisitId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BotVisit",
      default: null,
    },

    // مصدر الصورة - web_chat (شات الويب) أو whatsapp (بوت واتساب الحقيقي).
    // مستخدم فقط لتحديد أي الصور المرشحة للحذف التلقائي من Cloudflare R2
    // بعد ١٢ ساعة (شوف media-cleanup.service.js) - طلب صاحب المنتج إنه بس
    // صور شات الويب تتحذف تلقائياً (بوت واتساب مش مشمول).
    channel: {
      type: String,
      enum: ["web_chat", "whatsapp"],
      default: "whatsapp",
    },

    // تاريخ حذف الصورة فعلياً من R2 (لو انحذفت) - بيضل السجل والنقاط
    // بالداتابيز حتى بعد حذف الصورة نفسها، بس imageUrl بيصير null عشان ما
    // نعرض رابط مكسور. لو null، الصورة لسا موجودة (أو خارج نطاق الحذف
    // التلقائي - مش من شات الويب، أو R2 مش مضبوط أصلاً)
    imageDeletedAt: {
      type: Date,
      default: null,
    },

    imageUrl: {
      type: String,
      required: true,
    },
    // رقم الطاولة لو كتبه العميل جوا نفس الرسالة (اختياري - نص حر، مش رقم
    // صارم، لأنه ممكن يكون "5" أو "طاولة 5 قرب الشباك")
    tableNumber: {
      type: String,
      default: null,
      trim: true,
    },

    pointsAwarded: {
      type: Number,
      default: 0,
    },

    // اسم الأكلة - إما كتبها العميل بنفسه أو خمّنها الذكاء الاصطناعي من الصورة
    mealName: {
      type: String,
      default: null,
      trim: true,
    },
    // customer: العميل كتبها | ai: الذكاء الاصطناعي خمّنها من الصورة (بعد ما
    // العميل ما رد خلال المهلة) | null: لسا ما تحدد
    mealNameSource: {
      type: String,
      enum: ["customer", "ai", null],
      default: null,
    },
    // تصنيف عام للأكلة (شرقي/غربي/أخرى) - بيتحدد تلقائياً بالذكاء الاصطناعي
    // سواء من اسم الأكلة المكتوب أو من تحليل الصورة
    mealCategory: {
      type: String,
      enum: ["شرقي", "غربي", "أخرى", null],
      default: null,
    },
  },
  { timestamps: true }
);

mealPhotoSchema.index({ establishmentId: 1, createdAt: -1 });
mealPhotoSchema.index({ establishmentId: 1, mealName: 1 });
// مستخدم بـmedia-cleanup.service.js عشان يلاقي بسرعة صور شات الويب يلي
// عدت ١٢ ساعة وما انحذفت من R2 لسا
mealPhotoSchema.index({ channel: 1, imageDeletedAt: 1, createdAt: 1 });

module.exports = mongoose.model("MealPhoto", mealPhotoSchema);