const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // رقم الواتساب/الموبايل - هوية العميل الموحدة عبر كل المنشآت
    phone: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: null,
    },
    // معرّف واتساب الكامل (Baileys JID، مثلاً 9725xxxxxxxx@s.whatsapp.net) -
    // بنحتاجه عشان نقدر نبعت رسائل استباقية للعميل من الداشبورد (مش بس رد
    // على رسالة وارد) - بيتحدّث تلقائياً كل ما تواصل العميل مع البوت
    // 🩹 [Scalability fix] كان هاد الحقل بدون index رغم إنه بيتفحص على كل
    // اتصال شات ويب (Customer.exists({ waId }) بـ webChat.service.js عند كل
    // "join") - يعني كل فتحة تاب/reconnect كانت بتعمل Collection Scan كامل
    // على كل عملاء المنصة (مش بس منشأة وحدة). مع آلاف العملاء وعشرات/مئات
    // الاتصالات بالثانية وقت Reconnect Storm، هاد كان أول Bottleneck حقيقي
    // بقاعدة البيانات - index بسيط هون بيحوّلها لـO(log n) بدل O(n).
    waId: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    // صورة البروفايل - العميل بيرفعها بنفسه من تبويب "حسابي" بشات الويب
    avatarUrl: {
      type: String,
      default: null,
    },
    birthday: {
      type: Date,
      default: null,
    },
    // تفضيلات عامة تخص الشخص نفسه (مش مرتبطة بمنشأة محددة)، مثل نوع مفضل من الأكل
    preferences: [{ type: String, trim: true }],

    // 🆕 [فتح المحادثة يدوياً] لما تكون true، بتفتح صندوق الكتابة عند
    // العميل بشات الويب حتى لو محادثته "مقفولة" أصلاً (زيارته خلصت) - عشان
    // صاحب المنشأة يقدر يبعتله سؤال يدوي والعميل يقدر يرد عليه. لا علاقة
    // إلها بمنطق رحلة البوت (BotVisit/session) إطلاقاً - شوف webChat.service.js
    // (setManualChatOverride) وwhatsapp.service.js (شرط تجاهل handleIncomingMessage
    // وقت ما تكون مفعّلة). بتضل مفعّلة لحد ما صاحب المنشأة يسكرها يدوياً بنفسه.
    adminChatOverride: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Customer", customerSchema);