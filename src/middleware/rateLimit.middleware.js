const rateLimit = require("express-rate-limit");
const { ipKeyGenerator } = require("express-rate-limit");
const ApiError = require("../utils/ApiError");

// بيتنادى لما حد يتجاوز الحد المسموح - بيستخدم نفس شكل الأخطاء العادي بالمشروع
function rateLimitHandler(req, res, next, options) {
  next(new ApiError(429, "محاولات كتيرة، جرب مرة تانية بعد شوي"));
}

// حماية قوية جداً على تسجيل الدخول تحديداً - بتمنع Brute Force على الباسورد.
// محدودة بالـ IP + الإيميل المُرسَل مع بعض، عشان مهاجم واحد ما يقدر يجرب آلاف
// الباسوردات على إيميل واحد، وبنفس الوقت ما نمنع مستخدمين شرعيين تانيين
// عالإيميل تبعهم لو كانوا عالإنترنت نفسه (شركة/جامعة).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 دقيقة
  max: 8, // 8 محاولات كحد أقصى بكل نافذة زمنية
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req, res) => {
    const email = (req.body?.email || "").toLowerCase().trim();
    return `${ipKeyGenerator(req.ip)}:${email}`;
  },
  handler: rateLimitHandler,
});

// حماية عامة أخف على كل الـ API - خط دفاع ثاني ضد أي إساءة استخدام أو DoS بسيط
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
});

// حماية أشد قليلاً على إعادة تجديد التوكن - أقل تكراراً من الاستخدام العادي للـ API
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
});

// حماية على الديالوغ العام بالمنيو (POST /public/menu/:slug/lead) - endpoint
// عام بدون تسجيل دخول إطلاقاً وبيكتب بالقاعدة (عميل جديد)، فمعرّض للسبام أكتر
// من أي راوت تاني. أشد من حماية تسجيل الدخول نفسها.
const publicLeadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req, res) => ipKeyGenerator(req.ip),
  handler: rateLimitHandler,
});

module.exports = { loginLimiter, apiLimiter, refreshLimiter, publicLeadLimiter };