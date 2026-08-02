const mongoose = require("mongoose");

// سجل تدقيق لأي إجراء حساس (حذف، تعديل صلاحيات، تصدير بيانات...)
// يفيد بالأمان والامتثال، وبيوضح مين عمل شو وإيمتى.
const auditLogSchema = new mongoose.Schema(
  {
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      default: null, // فاضي لإجراءات على مستوى المنصة (super_admin)
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

    action: { type: String, required: true, trim: true }, // مثال: "customer.delete", "user.role_change"
    entityType: { type: String, trim: true, default: null }, // "Customer", "Campaign"...
    entityId: { type: mongoose.Schema.Types.ObjectId, default: null },

    before: { type: mongoose.Schema.Types.Mixed, default: null },
    after: { type: mongoose.Schema.Types.Mixed, default: null },

    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { timestamps: true }
);

auditLogSchema.index({ businessId: 1, createdAt: -1 });
auditLogSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
