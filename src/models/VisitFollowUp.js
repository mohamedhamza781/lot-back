const mongoose = require("mongoose");

// بيمثّل رسالة متابعة مجدولة بعد ما العميل يزور منشأة عن طريق بوت الواتساب:
// - rating: "كيف كان الأكل؟ قيّمه" (بعد ساعة من الزيارة)
// - invoice: "ابعتلنا فاتورتك" (بعد نص ساعة من رسالة التقييم)
// مخزّنة بقاعدة البيانات (مش setTimeout بالذاكرة) عشان لو السيرفر عمل
// ريستارت ما تضيع المواعيد المجدولة - سكربت الجدولة (followUp.service.js)
// بيفحص كل دقيقة شو المستحق يترسل.
const visitFollowUpSchema = new mongoose.Schema(
  {
    // ملاحظة: مش required دايماً - نوع "stall_reminder" ممكن ينجدول قبل ما
    // يتعمل سجل Customer أصلاً (مثلاً وإحنا لسا مستنيين اسم عميل جديد كلياً)
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    // رقم واتساب العميل بصيغة Baileys (972xxxxxxxxx@s.whatsapp.net) - نخزنه
    // مباشرة عشان نقدر نبعت الرسالة وقت الاستحقاق بدون ما نرجع نجيبه
    waId: {
      type: String,
      required: true,
    },

    type: {
      type: String,
      enum: [
        "meal_photo_request",
        "meal_name_ai_fallback",
        "rating_request",
        "visit_end_check",
        "stall_reminder",
        // 🩹 [جديد] "visit_auto_close" - إغلاق تلقائي للزيارة (نفس رسالة
        // ملخص النقاط) قبل ما تنتهي نافذة الـ12 ساعة بشوي، لو العميل ما
        // أكد صراحة إنه خلص زيارته (شوف followUp.service.js/scheduleVisitAutoClose)
        "visit_auto_close",
        // 🩹 [جديد] "rating_finalize" - معالجة مؤجلة (debounce) لرد العميل
        // على سؤال التقييم/الملاحظات. العميل كتير بيرد بأكتر من رسالة
        // متتالية (رسالة قصيرة الأول، وبعدها تفاصيل إضافية) - بدل ما
        // نقفل السؤال فوراً على أول رسالة، منستنى فترة قصيرة (شوف
        // RATING_DEBOUNCE_MS) عشان نلحق نجمع أي رسائل إضافية توصل بنفس
        // الفترة قبل ما نعتبر الرد مكتمل ونرسل الشكر/النقاط
        // (شوف scheduleRatingFinalize + handleRatingResponse/finalizeRating)
        "rating_finalize",
      ],
      required: true,
    },

    // مستخدم بس مع type: "stall_reminder" - حالة الجلسة (awaiting_name،
    // awaiting_photo...) يلي العميل كان واقف فيها وقت ما جدولنا التذكير،
    // عشان نتأكد وقت التنفيذ إنه لسا واقف بنفس السؤال (وإلا ما لازم نزعجه)
    stallState: {
      type: String,
      default: null,
    },
    // نفس نص رسالة البوت الأصلية بالحرف - لما يحين وقت التذكير، منعيد
    // بعتها زي ما هي (مش رسالة تذكير مختلفة)
    stallMessage: {
      type: String,
      default: null,
    },
    // كم مرة تكرر هاد التذكير لحد هلق - عشان نوقف بعد حد أقصى (شوف
    // MAX_STALL_REPEATS بـ followUp.service.js) وما نضل نزعج نفس الرقم للأبد
    stallRepeatCount: {
      type: Number,
      default: 0,
    },
    // 🆕 [تذكير شات الويب] معرّف رسالة البوت الأصلية (WebChatMessage._id)
    // يلي هاد التذكير عليها - مستخدم بس لعملاء شات الويب (waId بينتهي
    // بـ@webchat)، عشان وقت الاستحقاق نحط علامة "؟!" تحت هاي الرسالة
    // بالذات بدل ما نعيد بعت نصها من جديد (شوف processDueFollowUps).
    // null لعملاء واتساب الحقيقيين دايماً (بيضلوا ياخدوا السلوك القديم:
    // إعادة إرسال نفس نص الرسالة كتذكير)
    stallMessageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebChatMessage",
      default: null,
    },

    // مستخدم بس مع type: "meal_name_ai_fallback" - ربط مباشر بصورة الوجبة
    // يلي المفروض نحلل صورتها لو العميل ما رد باسمها
    mealPhotoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MealPhoto",
      default: null,
    },

    // مستخدم بس مع type: "rating_finalize" - كل رسائل العميل المتتالية
    // (مفصولة بسطر جديد) يلي وصلت خلال فترة الديباونس، ومنجمعها كـ"ملاحظة
    // واحدة" وقت التنفيذ الفعلي (شوف RATING_DEBOUNCE_MS بـ followUp.service.js)
    ratingText: {
      type: String,
      default: null,
    },

    scheduledAt: {
      type: Date,
      required: true,
      index: true,
    },

    status: {
      type: String,
      enum: ["pending", "sent", "cancelled", "failed"],
      default: "pending",
      index: true,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    // كم مرة حاولنا نبعتها وفشلنا (مثلاً انقطاع مؤقت باتصال واتساب) - عشان
    // نعيد المحاولة كم مرة قبل ما نستسلم نهائياً (شوف MAX_SEND_RETRIES بـ
    // followUp.service.js) بدل ما نضيّع الرسالة للأبد من أول فشل وحيد
    retryCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

// يفيد سكربت الجدولة لما يدور على المستحقات كل دقيقة
visitFollowUpSchema.index({ status: 1, scheduledAt: 1 });

module.exports = mongoose.model("VisitFollowUp", visitFollowUpSchema);