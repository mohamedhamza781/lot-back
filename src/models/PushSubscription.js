const mongoose = require("mongoose");

// اشتراك إشعارات Push لعميل شات الويب - محفوظ بالمتصفح نفسه (مش بحساب
// العميل بالضرورة، ممكن يكون عنده أكتر من جهاز/متصفح، كل وحدة إلها
// اشتراك منفصل). بنستخدمه لما نبعت متابعة مجدولة (طلب صورة، تذكير...)
// والعميل مش متصل حالياً بالـsocket (التاب مسكّر) - كبديل عن الرسالة
// المباشرة، عشان يوصله إشعار حتى لو الموقع مسكّر تماماً.
const pushSubscriptionSchema = new mongoose.Schema(
  {
    waId: {
      type: String,
      required: true,
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    // رابط صفحة شات الويب لهاد الاشتراك (مثلاً /chat/my-shop) - منخزنه
    // وقت الاشتراك عشان لما نبعت إشعار Push نعرف نحط نفس الرابط بالـdata
    // اللي بيقرأها sw.js بحدث notificationclick، فالضغطة توصل العميل
    // لصفحة شاته هو مباشرة، مش لجذر الموقع (يلي بيكون صفحة لوجن الداشبورد).
    url: {
      type: String,
      default: "/",
    },
    endpoint: {
      type: String,
      required: true,
      unique: true,
    },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("PushSubscription", pushSubscriptionSchema);