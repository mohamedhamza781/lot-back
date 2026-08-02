const mongoose = require("mongoose");

// سجل واحد بس بكل قاعدة البيانات (singleton) - إعدادات عامة على مستوى
// المنصة كاملة، يتحكم فيها سوبر أدمن بس. حالياً بس وضع بوت الواتساب.
const platformSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: "global",
      unique: true,
    },
    // shared: رقم واتساب واحد مشترك لكل المنشآت (الوضع الافتراضي/الأصلي)
    // per_establishment: كل منشأة برقم واتساب خاص فيها متصل لحاله
    whatsappMode: {
      type: String,
      enum: ["shared", "per_establishment"],
      default: "shared",
    },
  },
  { timestamps: true }
);

// بيرجع السجل الوحيد، وبينشئه بالإعدادات الافتراضية لو أول مرة
platformSettingsSchema.statics.getSingleton = async function () {
  let doc = await this.findOne({ key: "global" });
  if (!doc) doc = await this.create({ key: "global" });
  return doc;
};

module.exports = mongoose.model("PlatformSettings", platformSettingsSchema);