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

// Render (وأي منصة عندها reverse proxy قدام التطبيق) بتوصّل الطلب لـ
// Node داخلياً عبر http عادي حتى لو المستخدم شغال https، وبتبعت هيدر
// X-Forwarded-Proto يوضّح البروتوكول الحقيقي. بدون هاد السطر، إكسبرس
// بيتجاهل الهيدر وبيرجع req.protocol = "http" دايماً - وهاد كان بيكسر
// روابط الأيقونة المطلقة جوا manifest.json (شوف webChat.controller.js)
// لأنها كانت بتطلع http:// بصفحة https:// (mixed content)، فكروم كان
// يرفض يحمّل الأيقونة وما يعتبر الموقع قابل للتثبيت (PWA) إطلاقاً.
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