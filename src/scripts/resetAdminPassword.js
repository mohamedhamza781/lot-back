// تشغيل: node src/scripts/resetAdminPassword.js
// بيضمن وجود حساب super_admin بالإيميل والباسورد يلي بتحددهم — سواء كان
// الحساب موجود أصلاً (بيحدّث الباسورد إلها) أو لأ (بينشئه من جديد).
// مفيد لما تنسى الباسورد أو ما تكون متأكد إذا seedSuperAdmin.js اشتغل قبل.
//
// بتقدر تحدد الإيميل/الباسورد كـ arguments، وإلا رح ياخد القيم من .env
// (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD) أو الافتراضي.
//
// مثال: node src/scripts/resetAdminPassword.js admin@lotality.com MyNewPass123

require("dotenv").config();
const connectDB = require("../config/db");
const { User } = require("../models");

async function run() {
  await connectDB();

  const email = process.argv[2] || process.env.SEED_ADMIN_EMAIL || "admin@lotality.com";
  const password = process.argv[3] || process.env.SEED_ADMIN_PASSWORD || "changeme123";

  if (password.length < 6) {
    console.error("الباسورد لازم يكون ٦ أحرف على الأقل.");
    process.exit(1);
  }

  let user = await User.findOne({ email: email.toLowerCase() }).select("+password");

  if (user) {
    user.password = password; // الـ pre-save hook بيشفرها تلقائيًا
    user.isActive = true;
    await user.save();
    console.log(`تم تحديث الباسورد لحساب موجود: ${email} / ${password}`);
  } else {
    await User.create({
      name: "Super Admin",
      email,
      password,
      role: "super_admin",
    });
    console.log(`تم إنشاء super_admin جديد: ${email} / ${password}`);
  }

  console.log("جرب تسجل دخول فيهم هلأ.");
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
