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

module.exports = mongoose.model("MealPhoto", mealPhotoSchema);