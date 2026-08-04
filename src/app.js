const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const compression = require("compression");

const routes = require("./routes");
const { errorMiddleware, notFoundMiddleware } = require("./middleware/error.middleware");
const { apiLimiter } = require("./middleware/rateLimit.middleware");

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
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || "*",
    credentials: true,
  })
);
app.use(express.json());
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

app.get("/health", (req, res) => {
  const cloudinaryService = require("./services/cloudinary.service");
  const pushService = require("./services/push.service");
  res.json({
    status: "ok",
    integrations: {
      cloudinary: cloudinaryService.isConfigured(),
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