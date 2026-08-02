const mongoose = require("mongoose");

// سجل كل رسالة واتساب (صادرة أو واردة) - أساس تتبع الحملات (delivered/read/responded)
// وأيضاً سجل محادثة العميل الكامل مع البزنس.
const messageSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Campaign",
      default: null, // فاضي لو رسالة عادية مش جزء من حملة
    },

    direction: { type: String, enum: ["inbound", "outbound"], required: true },
    body: { type: String, trim: true, default: "" },

    // معرّف رسالة Meta Cloud API (wamid...) - لازم لربط تحديثات status اللي بتيجي بالـ webhook
    whatsappMessageId: { type: String, default: null, index: true },

    // بس للرسائل الصادرة (حملات/ردود تلقائية)
    status: {
      type: String,
      enum: ["queued", "sent", "delivered", "read", "failed"],
      default: null,
    },
    deliveredAt: { type: Date, default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

messageSchema.index({ businessId: 1, customerId: 1, createdAt: -1 });

module.exports = mongoose.model("Message", messageSchema);
