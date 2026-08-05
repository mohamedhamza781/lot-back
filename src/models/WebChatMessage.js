const mongoose = require("mongoose");

// سجل رسائل "شات الويب" (مش واتساب الرسمي - شوف Message بموديول
// whatsapp/message.model.js لهيك) - بنحفظ هون كل رسالة (من العميل أو من
// البوت) عشان لما العميل يعمل ريفرش للصفحة، نقدر نرجّع له نفس المحادثة
// كاملة بدل ما تبلش من الصفر. مفتاح على waId (نفس الـchatId المحفوظ عند
// العميل بـlocalStorage) بدل customerId، لأنه ممكن توصل رسائل قبل ما
// يتسجّل العميل فعلياً (اسمه/رقمه لسا مش معروفين).
const webChatMessageSchema = new mongoose.Schema(
  {
    waId: {
      type: String,
      required: true,
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      default: null,
    },
    from: {
      type: String,
      enum: ["me", "bot"],
      required: true,
    },
    text: { type: String, trim: true, default: "" },
    at: { type: Date, default: Date.now },
    // معرّف فريد بولّده الفرونت إند لحظة الإنشاء (قبل حتى ما تنبعت
    // للسيرفر) - أساس ضمان "الإرسال مرة وحدة بالظبط" لرسائل outbox
    // المحلي (شوف WebChat.jsx): لو نفس الرسالة انبعتت مرتين (مثلاً وصل
    // تأكيد الحفظ الأول للعميل متأخر/ضاع، فأعاد المحاولة تلقائياً)،
    // منستخدمه لنكتشف إنها أصلاً محفوظة ومنتجاهل التكرار، بدل ما نعالجها
    // مرتين ونضاعف نقاط/ردود البوت بالغلط
    clientMsgId: { type: String, default: null },
    // [Change 5] رابط الصورة لو الرسالة صورة وجبة (مش نص) - بيتحفظ عند رفع
    // الصورة عبر REST (/photo endpoint) عشان تظهر بالتاريخ بعد ريفرش الصفحة
    imageUrl: { type: String, default: null },
  },
  { timestamps: true }
);

webChatMessageSchema.index({ waId: 1, at: 1 });
webChatMessageSchema.index(
  { waId: 1, clientMsgId: 1 },
  { unique: true, partialFilterExpression: { clientMsgId: { $type: "string" } } }
);

module.exports = mongoose.model("WebChatMessage", webChatMessageSchema);