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
  },
  { timestamps: true }
);

webChatMessageSchema.index({ waId: 1, at: 1 });

module.exports = mongoose.model("WebChatMessage", webChatMessageSchema);