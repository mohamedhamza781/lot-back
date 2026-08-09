const mongoose = require("mongoose");

// بيتبع حالة "المحادثة" الحالية مع كل رقم واتساب، عشان البوت يعرف
// شو هو الخطوة الجاية (مثلاً مستني اسم العميل) وليش منشأة عم يسجله.
// السبب إنه محفوظة بقاعدة البيانات مش بالذاكرة بس: لو السيرفر أعاد التشغيل
// ما نفقد وين وصلت المحادثة.
const whatsAppSessionSchema = new mongoose.Schema(
  {
    // رقم واتساب العميل (صيغة Baileys: 9725xxxxxxx@s.whatsapp.net)
    waId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      default: null,
    },
    // idle: ما في محادثة نشطة | awaiting_name: مستنيين اسم العميل عشان نكمل التسجيل
    // awaiting_phone_confirm: النظام ما قدر يتأكد من رقم واتساب العميل تلقائياً
    // (حالة نادرة بسبب ميزة خصوصية عند واتساب) فمنسأله يأكده بنفسه
    // awaiting_photo: مستنيين صورة الوجبة (+ رقم الطاولة اختياري)
    // awaiting_meal_name: مستنيين اسم الأكلة (بعد الصورة، قبل التقييم)
    // awaiting_rating: مستنيين رأي العميل بتجربته
    // awaiting_visit_end: مستنيين تأكيد إنه خلص زيارته (نعم/لا)
    state: {
      type: String,
      enum: [
        "idle",
        "awaiting_name",
        "awaiting_phone_confirm",
        "awaiting_photo",
        "awaiting_meal_name",
        "awaiting_rating",
        "awaiting_visit_end",
      ],
      default: "idle",
    },
    // بيتخزن مؤقتاً وقت انتظار تأكيد الرقم (بعد ما ياخد الاسم، قبل ما يتأكد
    // الرقم) عشان نقدر نكمل التسجيل بالاسم والرقم المؤكد سوا
    pendingName: {
      type: String,
      default: null,
    },
    // كود الإحالة (لو انضم عن طريق QR مشاهير أو رابط دعوة صديق) - اتلقط من
    // أول رسالة، ومحفوظ هون لحد ما يخلص التسجيل (بعد كم رسالة: اسم، تأكيد رقم..)
    pendingReferralCode: {
      type: String,
      default: null,
    },
    // 🆕 لحظة "قراءة QR"/أول تواصل فعلي لهاي المحاولة الحالية للتسجيل -
    // بتنحط مرة وحدة لما الجلسة تدخل "awaiting_name" لأول مرة (تسجيل
    // عميل جديد كلياً)، وبتضل ثابتة خلال باقي خطوات التسجيل (تأكيد
    // الرقم...). الهدف: جدولة رسالة "طلب صورة الوجبة" (بعد 15 دقيقة)
    // تنطلق من هاي اللحظة بالضبط - مش من لحظة *إتمام* التسجيل، اللي
    // ممكن تتأخر شوي حسب وقت تعبئة الاسم/الرقم من طرف العميل. شوف
    // completeFirstVisitRegistration وfollowUpService.schedulePhotoRequest
    // بـwhatsapp.service.js لتفاصيل الاستخدام.
    qrScannedAt: {
      type: Date,
      default: null,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
    // آخر مرة بعتنا فيها تنبيه "انتهت الزيارة السابقة، استخدم ماسح QR جوا
    // الشات" (شوف handleReturnVisit بـwhatsapp.service.js) - عشان نطبّق
    // تهدئة بسيطة وما نكرر نفس الرسالة على كل رسالة عادية يبعتها العميل
    // وهو أصلاً واقف بنفس الحالة (لسا ما استخدم الماسح الداخلي)
    lastVisitEndedNoticeAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("WhatsAppSession", whatsAppSessionSchema);