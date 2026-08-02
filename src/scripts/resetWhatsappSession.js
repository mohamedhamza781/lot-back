// تشغيل: node src/scripts/resetWhatsappSession.js <رقم أو waId>
//
// بيصفّر جلسة محادثة عالقة (awaiting_name / awaiting_phone_confirm / ...)
// لرقم واتساب محدد ويرجعها idle، وبيلغي أي تذكيرات "لسا ما جاوبت" معلّقة
// إله. مفيد وقت التجريب (لما تعيد اختبار رحلة التسجيل من الأول بنفس رقمك)
// أو لدعم عميل حقيقي انعلقت جلسته لأي سبب.
//
// بتقدر تمرر الرقم بأي صيغة (مع أو بدون "@s.whatsapp.net", مع أو بدون
// صفر/كود دولة زيادة) - السكريبت بيدور بمطابقة جزئية.
//
// مثال: node src/scripts/resetWhatsappSession.js 972521234567
// مثال: node src/scripts/resetWhatsappSession.js 972521234567@s.whatsapp.net

require("dotenv").config();
const connectDB = require("../config/db");
const { WhatsAppSession, VisitFollowUp } = require("../models");

async function run() {
  await connectDB();

  const input = process.argv[2];
  if (!input) {
    console.error("استخدم: node src/scripts/resetWhatsappSession.js <رقم أو waId>");
    process.exit(1);
  }

  const digitsOnly = input.replace(/[^\d]/g, "");
  const sessions = await WhatsAppSession.find({
    $or: [{ waId: input }, { waId: new RegExp(digitsOnly) }],
  });

  if (sessions.length === 0) {
    console.log(`ما لقيت أي جلسة مطابقة لـ "${input}".`);
    process.exit(0);
  }

  for (const session of sessions) {
    console.log(`جلسة ${session.waId}: كانت بحالة "${session.state}" - عم نصفّرها لـ idle.`);
    session.state = "idle";
    session.establishmentId = null;
    session.pendingName = null;
    session.pendingReferralCode = null;
    await session.save();

    const cancelled = await VisitFollowUp.updateMany(
      { waId: session.waId, status: "pending" },
      { $set: { status: "cancelled" } }
    );
    console.log(`تم إلغاء ${cancelled.modifiedCount || 0} متابعة/تذكير معلّق لنفس الرقم.`);
  }

  console.log("خلص - جرب ابعت رسالة جديدة (أو امسح QR من جديد) وشوف الرحلة رح تبلّش من الترحيب.");
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});