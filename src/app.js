const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const compression = require("compression");

const routes = require("./routes");
const { errorMiddleware, notFoundMiddleware } = require("./middleware/error.middleware");
const { apiLimiter } = require("./middleware/rateLimit.middleware");
const { getAllowedOrigins } = require("./utils/clientOrigin");

const app = express();

// 🩹 لازم نثق بالـ reverse proxy (أي منصة استضافة بترمّي التطبيق ورا proxy
// بيسوّي TLS termination - وهاد شبه أكيد وضعنا بالإنتاج) عشان Express يقرأ
// X-Forwarded-Proto صح. من غيرها، req.protocol دايماً بيرجع "http" حتى لو
// الطلب الحقيقي كان https - وهاد بالضبط سبب مشكلة تثبيت PWA على أندرويد:
// getManifest بـwebChat.controller.js بيبني روابط الأيقونات (icons[].src)
// اعتماداً على req.protocol؛ لو رجعت "http" بالغلط بينما الموقع نفسه
// https، Chrome بيرفض اعتبار الموقع "قابل للتثبيت" (شبه mixed-content على
// أيقونة الـmanifest) ويطلع بصمت - فيضطر المستخدم يستخدم "Add to Home
// screen" العادي (اختصار/bookmark بس) بدل التثبيت الحقيقي، وهاد يلي بيطلع
// شريط الـURL فوق. آيفون/سفاري ما بيتأثر بهاي المشكلة إطلاقاً لأنه أساساً
// ما بيعتمد عالـmanifest.json، بيعتمد على meta tags الثابتة (اشتغل صح حتى
// قبل هالإصلاح - وهاد بالظبط سبب الفرق بين الجهازين يلي لاحظته).
app.set("trust proxy", 1);

app.use(
  helmet({
    // بدون هاد، helmet بيمنع تحميل الصور من دومين تاني (الفرونت بلوكال بورت
    // مختلف عن الباك إند) — لازم نسمح صراحة إنه يتحمّلوا cross-origin.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);
// ضغط gzip/brotli لكل الردود (JSON + الصور المخدومة من /uploads) - تقليل
// حجم البيانات المنقولة كثير خصوصاً لردود JSON الكبيرة (قوائم عملاء، منيو
// كامل...)، وبالتالي تحميل أسرع للموقع/الداشبورد خصوصاً على نت بطيء
app.use(compression());
// بيقبل أكتر من origin مفصولين بفاصلة بمتغيّر CLIENT_ORIGIN (مثلاً:
// "https://kajops.com,https://www.kajops.com") - مفيد لدعم النسخة بـ www
// وبدونها مع بعض بدون الحاجة لـ redirect على مستوى DNS. (منطق التقسيم
// موحّد هلق بـutils/clientOrigin.js - شوف الملف لتفاصيل ليش لازم يكون
// موحّد؛ باقي الأماكن يلي كانت بتستخدم process.env.CLIENT_ORIGIN مباشرة
// كنص خام كانت بتنكسر لما يصير فيه أكتر من دومين بالمتغيّر)
const allowedOrigins = getAllowedOrigins();

app.use(
  cors({
    origin: (origin, callback) => {
      // بدون origin (Postman، سيرفر لسيرفر...) أو "*" مسموح بالكامل
      if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
  })
);

app.use(express.json());
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

// 🩹 [Scalability fix] الـhealth endpoint القديم كان دايماً بيرجع "ok" حتى
// لو قاعدة البيانات فعلياً مقطوعة - يعني لو Render (أو أي auto-scaler/load
// balancer قدام أكثر من instance مستقبلاً) بيعتمد على /health عشان يقرر
// أي instance حية، كان ممكن يفضل يوجّه ترافيك لـinstance عاجزة عن خدمة أي
// طلب حقيقي (كل طلب بيوصلها هيفشل بـMONGO_SERVER_SELECTION_TIMEOUT_MS).
// هلق منتحقق فعلياً من mongoose.connection.readyState (0=disconnected,
// 1=connected, 2=connecting, 3=disconnecting) - ومنرجع 503 لو مش 1، عشان
// أي health check حقيقي (Render أو غيره) يقدر يتصرف صح. ما منكشف أي تفاصيل
// حساسة (URI، أسماء سيرفرات...) بالرد.
const mongoose = require("mongoose");
app.get("/health", (req, res) => {
  const cloudflareR2Service = require("./services/cloudflareR2.service");
  const pushService = require("./services/push.service");
  const dbState = mongoose.connection.readyState;
  const dbOk = dbState === 1;
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? "ok" : "degraded",
    database: dbOk ? "connected" : "unavailable",
    integrations: {
      cloudflareR2: cloudflareR2Service.isConfigured(),
      redisCache: Boolean(process.env.REDIS_URL),
      pushNotifications: pushService.ensureConfigured(),
    },
  });
});

// الصور المرفوعة (صور الأصناف بالمنيو) بتنقرأ مباشرة من هون، بدون /api
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

// حماية عامة ضد إساءة الاستخدام/DoS بسيط على كل الـ API - حمايات أشد ومحددة
// أكتر (تسجيل الدخول، النماذج العامة...) مطبّقة كمان على راوتاتها تحديداً
app.use("/api", apiLimiter, routes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;