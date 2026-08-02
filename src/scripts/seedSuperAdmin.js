// تشغيل: node src/scripts/seedSuperAdmin.js
// بينشئ أول حساب super_admin عشان تقدر تسجل دخول أول مرة (لسا ما في endpoint تسجيل عام لأسباب أمان)
require("dotenv").config();
const connectDB = require("../config/db");
const { User } = require("../models");

async function run() {
  await connectDB();

  const email = process.env.SEED_ADMIN_EMAIL || "admin@lotality.com";
  const password = process.env.SEED_ADMIN_PASSWORD || "changeme123";

  const existing = await User.findOne({ email });
  if (existing) {
    console.log(`المستخدم ${email} موجود بالفعل.`);
    process.exit(0);
  }

  await User.create({
    name: "Super Admin",
    email,
    password,
    role: "super_admin",
  });

  console.log(`تم إنشاء super_admin: ${email} / ${password}`);
  console.log("غيّر كلمة السر بأقرب وقت.");
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
