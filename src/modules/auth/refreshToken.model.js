const mongoose = require("mongoose");

// Refresh tokens منفصلة عن access token القصير العمر، عشان ندعم تسجيل خروج
// حقيقي (إبطال توكن معيّن) وتدوير التوكنات بأمان.
const refreshTokenSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // منخزن hash بس، مش التوكن الخام - حتى لو تسرّبت القاعدة ما ينسرق التوكن
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    userAgent: { type: String, default: null },
    ip: { type: String, default: null },
  },
  { timestamps: true }
);

// TTL index - مونجو بيحذف التوكنات المنتهية تلقائياً
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("RefreshToken", refreshTokenSchema);
