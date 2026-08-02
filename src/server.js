require("dotenv").config();

const http = require("http");
const app = require("./app");
const connectDB = require("./config/db");
const { initWhatsApp } = require("./services/whatsapp.service");
const { initWebChat } = require("./services/webChat.service");
const { startAtRiskScheduler } = require("./services/atRisk.service");
const { startClassificationScheduler } = require("./services/classification.service");

const PORT = process.env.PORT || 5000;

async function start() {
  await connectDB();

  // http.Server صريح (بدل app.listen() المباشر) - لازم نفس السيرفر الخام
  // عشان نقدر نعلّق عليه Socket.io (شات الويب) بالإضافة لـ Express العادي
  const server = http.createServer(app);
  initWebChat(server);

  server.listen(PORT, () => {
    console.log(`Lotality backend running on http://localhost:${PORT}`);
  });

  // تقرير سريع بالتيرمنال عن حالة كل تكامل اختياري (شغّال أو لأ) - عشان
  // تتأكد فوراً وقت التشغيل إنه Cloudinary/Redis/Push فعلاً مربوطين صح،
  // بدل ما تكتشف بس لما تجرب رفع صورة أو تفتح المنيو
  const cloudinaryService = require("./services/cloudinary.service");
  const pushService = require("./services/push.service");
  console.log("—".repeat(40));
  console.log(`☁️  Cloudinary: ${cloudinaryService.isConfigured() ? "✅ متصل" : "⭕ مش مفعّل (تخزين محلي)"}`);
  console.log(`⚡ Redis Cache: ${process.env.REDIS_URL ? "✅ متصل" : "⭕ مش مفعّل"}`);
  console.log(`🔔 Push (VAPID): ${pushService.ensureConfigured() ? "✅ متصل" : "⭕ مش مفعّل"}`);
  console.log("—".repeat(40));

  // فحص دوري للعملاء المهددين بالفقد (عدم نشاط أو كسر نمط الزيارة المعتاد)
  // وتنبيه أصحاب المطاعم عبر الداشبورد - شوف services/atRisk.service.js
  startAtRiskScheduler();

  // إعادة حساب تصنيف العملاء الدوري (نشاط + recency) - شوف
  // services/classification.service.js. مستقلة عن atRiskScheduler فوق:
  // هاي بتحدّث activityTier/recencyStatus على كل بروفايل، والتانية بترسل
  // تنبيهات "at_risk_alert" بقواعد إضافية (عدم نشاط بسيط + كسر نمط أسبوعي).
  startClassificationScheduler();

  // بوت الواتساب اختياري (WHATSAPP_BOT_ENABLED=true) عشان ما يعطل التطوير
  // المحلي العادي لمين ما بحتاجه. initWhatsApp() صارت async (Baileys بتجهز
  // بيانات الجلسة قبل ما تفتح الاتصال) - لازم نمسك أي خطأ هون وإلا بينبلع
  // بصمت ويضل البوت "غير متصل" بدون أي تفسير بالتيرمنال.
  initWhatsApp().catch((err) => {
    console.error("WhatsApp bot: فشل التشغيل الأولي:", err);
  });
}

start();