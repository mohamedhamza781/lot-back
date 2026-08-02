const mongoose = require("mongoose");

// إشعارات داخل الداشبورد (مش واتساب) - بتترسل realtime عن طريق Socket.io
const notificationSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    // فاضي = إشعار لكل مستخدمين المنشأة، وإلا مستخدم محدد بس
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },

    type: {
      type: String,
      enum: ["new_customer", "new_order", "campaign_finished", "at_risk_alert", "system", "manual_whatsapp_reply"],
      required: true,
    },
    title: { type: String, required: true, trim: true },
    body: { type: String, trim: true, default: "" },
    // بيانات إضافية حسب النوع (مثلاً customerId أو orderId)
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },

    isRead: { type: Boolean, default: false },
  },
  { timestamps: true }
);

notificationSchema.index({ businessId: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);