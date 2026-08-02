// تصفير كامل لعميل تجريبي معيّن - عشان تقدر تسجّل من الصفر تماماً وكأنك
// عميل جديد كلياً (بدون ما يلاقيك الكود "عميل موجود مسبقاً" ويعلّق شاشة
// "جاري إنشاء حسابك" للأبد بانتظار رد ما رح يجي).
//
// ⚠️ تحذير: هاد بيمسح بيانات حقيقية (نقاط، صور، زيارات) لهاد الرقم تحديداً
// بكل المنشآت. استخدمه بس لأرقام تجريبية خاصة فيك، مش لعميل حقيقي.
//
// الاستخدام:
// node src/scripts/resetTestCustomer.js <رقم الهاتف>
// مثال: node src/scripts/resetTestCustomer.js 970599123456

require("dotenv").config();
const connectDB = require("../config/db");
const {
  Customer,
  CustomerProfile,
  MealPhoto,
  BotVisit,
  WhatsAppSession,
  VisitFollowUp,
  PushSubscription,
} = require("../models");

async function run() {
  await connectDB();

  const phone = process.argv[2];
  if (!phone) {
    console.error("استخدم: node src/scripts/resetTestCustomer.js <رقم الهاتف>");
    process.exit(1);
  }

  const digits = phone.replace(/[^\d]/g, "");
  const customer = await Customer.findOne({ phone: digits });

  if (!customer) {
    console.log(`ما لقيت أي عميل مسجّل برقم "${digits}". ما في شي نصفّره.`);
    process.exit(0);
  }

  console.log(`لقيت العميل: ${customer.name} (${customer.phone}) - waId: ${customer.waId || "بدون"}`);

  const profiles = await CustomerProfile.deleteMany({ customerId: customer._id });
  const photos = await MealPhoto.deleteMany({ customerId: customer._id });
  const visits = await BotVisit.deleteMany({ customerId: customer._id });

  let sessions = { deletedCount: 0 };
  let followUps = { deletedCount: 0 };
  let pushSubs = { deletedCount: 0 };
  if (customer.waId) {
    sessions = await WhatsAppSession.deleteMany({ waId: customer.waId });
    followUps = await VisitFollowUp.deleteMany({ waId: customer.waId });
    pushSubs = await PushSubscription.deleteMany({ waId: customer.waId }).catch(() => ({ deletedCount: 0 }));
  }

  await Customer.deleteOne({ _id: customer._id });

  console.log("تم مسح:");
  console.log(`  - ${profiles.deletedCount} ملف عضوية (CustomerProfile)`);
  console.log(`  - ${photos.deletedCount} صورة وجبة`);
  console.log(`  - ${visits.deletedCount} زيارة (BotVisit)`);
  console.log(`  - ${sessions.deletedCount} جلسة محادثة`);
  console.log(`  - ${followUps.deletedCount} متابعة/تذكير معلّق`);
  console.log(`  - ${pushSubs.deletedCount} اشتراك إشعارات`);
  console.log(`  - سجل العميل نفسه`);
  console.log("\nخلص - الرقم هلق كإنه ما سجّل قبل بحياته. امسح localStorage بالمتصفح كمان (أو افتح incognito) وجرّب من الصفر.");

  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});