// سكربت لاسترجاع الدخول لما تنسى بياناتك - بيشتغل مباشرة عالداتابيز بتاعتك
// (نفس الـ MONGO_URI يلي بملف .env)، بدون ما يحتاج سيرفر شغال.
//
// كلمة السر مخزّنة مشفّرة (bcrypt) بقاعدة البيانات - ما في طريقة "نجيبها"
// زي ما هي، بس نقدر نحطلك وحدة جديدة مباشرة.
//
// ═══════════════════════════════════════════════════════════════
// الاستخدام:
//
// ١) إذا نسيت الإيميل نفسه كمان - شوف كل المستخدمين المسجّلين:
//    node src/scripts/resetPassword.js --list
//
// ٢) لما تعرف الإيميل - حط كلمة سر جديدة إله:
//    node src/scripts/resetPassword.js ahmad@aqar.ps كلمة_سر_جديدة
// ═══════════════════════════════════════════════════════════════

require("dotenv").config();
const connectDB = require("../config/db");
const { User } = require("../models");

async function run() {
  await connectDB();

  const [, , arg1, arg2] = process.argv;

  // === وضع "اعرض كل المستخدمين" ===
  if (arg1 === "--list" || !arg1) {
    const users = await User.find({}).select("name email role establishmentId isActive");
    if (users.length === 0) {
      console.log("ما في ولا مستخدم بقاعدة البيانات.");
    } else {
      console.log(`لقيت ${users.length} مستخدم:\n`);
      users.forEach((u) => {
        console.log(
          `- ${u.email}  |  ${u.name}  |  ${u.role}${
            u.establishmentId ? `  |  establishmentId: ${u.establishmentId}` : ""
          }${u.isActive === false ? "  |  ⚠️ معطّل" : ""}`
        );
      });
      console.log("\nلما تعرف الإيميل: node src/scripts/resetPassword.js <الإيميل> <كلمة_السر_الجديدة>");
    }
    process.exit(0);
  }

  // === وضع "حط كلمة سر جديدة" ===
  const email = arg1;
  const newPassword = arg2;

  if (!newPassword) {
    console.error("لازم تحدد كلمة سر جديدة كمان.\nمثال: node src/scripts/resetPassword.js ahmad@aqar.ps myNewPass123");
    process.exit(1);
  }
  if (newPassword.length < 6) {
    console.error("كلمة السر لازم تكون ٦ أحرف/أرقام على الأقل (نفس شرط الموديل).");
    process.exit(1);
  }

  // لازم select("+password") عشان نقدر نستدعي .save() بشكل سليم (الحقل
  // معمول له select:false بالموديل الأصلي)
  const user = await User.findOne({ email }).select("+password");
  if (!user) {
    console.error(`ما في مستخدم بهاد الإيميل: ${email}`);
    console.error("جرب: node src/scripts/resetPassword.js --list لعرض كل الإيميلات المسجّلة.");
    process.exit(1);
  }

  // بنحطها عن طريق .password + .save() (مش findOneAndUpdate) عشان يشتغل
  // الـ pre("save") hook يلي بيشفّرها بـ bcrypt تلقائياً - نفس آلية أي
  // تسجيل عادي بالنظام
  user.password = newPassword;
  await user.save();

  console.log(`تم تغيير كلمة السر لـ ${email} بنجاح.`);
  console.log(`سجّل دخول بـ: ${email} / ${newPassword}`);
  process.exit(0);
}

run().catch((err) => {
  console.error("صار خطأ:", err.message);
  process.exit(1);
});