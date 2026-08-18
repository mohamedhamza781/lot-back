require("dotenv").config();

const http = require("http");
const app = require("./app");
const connectDB = require("./config/db");
const whatsappService = require("./services/whatsapp.service");
const { initWebChat } = require("./services/webChat.service");
const followUpService = require("./services/followUp.service");
const { startAtRiskScheduler } = require("./services/atRisk.service");
const { startClassificationScheduler } = require("./services/classification.service");
const { startMediaCleanupScheduler } = require("./services/mediaCleanup.service");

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
  // تتأكد فوراً وقت التشغيل إنه Cloudflare R2/Redis/Push فعلاً مربوطين صح،
  // بدل ما تكتشف بس لما تجرب رفع صورة أو تفتح المنيو
  const cloudflareR2Service = require("./services/cloudflareR2.service");
  const pushService = require("./services/push.service");
  console.log("—".repeat(40));
  console.log(`☁️  Cloudflare R2: ${cloudflareR2Service.isConfigured() ? "✅ متصل" : "⭕ مش مفعّل (تخزين محلي)"}`);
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

  // حذف صور الوجبات (شات ويب بس) من Cloudflare R2 بعد ١٢ ساعة من رفعها -
  // شوف services/mediaCleanup.service.js
  startMediaCleanupScheduler();

  // 🩹 باگ جذري كان يوقف كل رسائل المتابعة المجدولة (تقييم، نهاية زيارة،
  // تخمين اسم الأكلة...) لعملاء شات الويب بالكامل: followUpService.configure()
  // وstartFollowUpScheduler() كانوا ينادوا بس من جوا مسار اتصال واتساب
  // (Baileys) - يعني لو WHATSAPP_BOT_ENABLED مو "true"، أو حتى لو مفعّل
  // بس ما في رقم واتساب حقيقي متصل فعلياً (لسا واقف على شاشة QR)، الجدولة
  // (processDueFollowUps) ما كانت تشتغل إطلاقاً - لحتى لعملاء شات الويب
  // يلي أصلاً ما إلهم أي علاقة بواتساب. sendMessage() بذاتها بتتعامل مع
  // عملاء شات الويب بشكل مستقل تماماً عن أي اتصال Baileys (شوف أول سطرين
  // فيها بـwhatsapp.service.js) - فمفروض نفعّل الجدولة دايماً من هون بغض
  // النظر عن حالة بوت الواتساب، مش نستناها اتصال واتساب ينجح.
  followUpService.configure({ sendMessage: whatsappService.sendMessage });
  followUpService.startFollowUpScheduler();

  // بوت الواتساب اختياري (WHATSAPP_BOT_ENABLED=true) عشان ما يعطل التطوير
  // المحلي العادي لمين ما بحتاجه. initWhatsApp() صارت async (Baileys بتجهز
  // بيانات الجلسة قبل ما تفتح الاتصال) - لازم نمسك أي خطأ هون وإلا بينبلع
  // بصمت ويضل البوت "غير متصل" بدون أي تفسير بالتيرمنال.
  whatsappService.initWhatsApp().catch((err) => {
    console.error("WhatsApp bot: فشل التشغيل الأولي:", err);
  });
}

start();