const mongoose = require("mongoose");

// كود إحالة - نوعين:
//   celebrity: كود ثابت بينشئه صاحب المطعم يدوياً (QR/رابط بيوزّعه على مشهور
//   أو صفحة/حملة معيّنة) - label بيوصف الحملة (مثلاً اسم المشهور).
//   customer: كود شخصي تلقائي لكل عميل قديم - بيشاركه مع أصدقائه (رابط
//   دعوة)، وكل ما صديق ينضم عن طريقه بياخد صاحبه (referrerCustomerId)
//   نقاط إحالة (شوف Establishment.engagementPoints.referral).
//
// آلية العمل: الكود بينضاف داخل رسالة الواتساب المُعبّأة مسبقاً برابط
// wa.me (مع كود المنشأة كمان)، والبوت (whatsapp.service.js) بيلتقطه وقت
// أول تواصل عشان ينسب العميل الجديد لمصدره الصح (source) ويكافئ المُحيل.
const referralCodeSchema = new mongoose.Schema(
  {
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["celebrity", "customer"],
      required: true,
    },
    // للمشاهير: اسم/وصف الحملة (مثلاً اسم المشهور أو "حملة رمضان"). فاضي دايماً لكود العميل
    label: {
      type: String,
      default: null,
      trim: true,
    },
    // للعملاء: صاحب الرابط يلي بياخد النقاط لما حدا ينضم عن طريقه. فاضي دايماً لكود المشاهير
    referrerCustomerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    // كم عميل جديد انضم فعلياً عن طريق هاد الكود
    signupCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

referralCodeSchema.index({ establishmentId: 1, type: 1, createdAt: -1 });
// كود شخصي واحد بس لكل عميل بكل منشأة (ما بنولّد له كذا كود)
referralCodeSchema.index(
  { establishmentId: 1, referrerCustomerId: 1 },
  { unique: true, partialFilterExpression: { type: "customer" } }
);

module.exports = mongoose.model("ReferralCode", referralCodeSchema);