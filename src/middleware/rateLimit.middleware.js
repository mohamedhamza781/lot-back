const rateLimit = require("express-rate-limit");
const { ipKeyGenerator } = require("express-rate-limit");
const ApiError = require("../utils/ApiError");

// بيتنادى لما حد يتجاوز الحد المسموح - بيستخدم نفس شكل الأخطاء العادي بالمشروع
function rateLimitHandler(req, res, next, options) {
  next(new ApiError(429, "محاولات كتيرة، جرب مرة تانية بعد شوي"));
}

// 🩹 [Scalability - Horizontal scaling] express-rate-limit افتراضياً بيخزّن
// العدادات بالـMemory (MemoryStore) - يعني لو شغّلنا أكتر من instance واحدة
// (مطلوب بالقسم 12/13 عشان نوصل 2000-5000 مستخدم)، كل instance بتعد لحالها
// بشكل مستقل تماماً. النتيجة العملية: لو load balancer وزّع طلبات نفس الـIP
// على 4 instances، كل وحدة بتسمح بحد "max" الكامل لحالها - يعني الحد
// الفعلي بيصير max×عدد الـinstances (مثلاً 500×4=2000 بدل 500) - أضعف من
// المطلوب بس مش خطير. الأخطر: لو instance بترستارت (deploy جديد، أو
// autoscaling بينزل عدد الinstances)، العداد بيتصفر لحالها بدون تنسيق -
// سلوك غير متوقع لحماية Brute Force بالذات (loginLimiter).
// الحل: Redis store مشترك بين كل الـinstances - نفس فلسفة باقي الميزات
// الاختيارية بالمشروع (مفعّل بس لو REDIS_URL موجودة، وإلا MemoryStore
// العادي زي ما كان - النظام بيشتغل صح بالحالتين، بس أدق أفقياً مع Redis).
function buildStore() {
  if (!process.env.REDIS_URL) return undefined; // undefined = MemoryStore الافتراضي
  try {
    const { RedisStore } = require("rate-limit-redis");
    const { Redis } = require("ioredis");
    const client = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
    client.on("error", (err) => console.error("rateLimit.middleware: Redis store error:", err.message));
    return new RedisStore({
      sendCommand: (...args) => client.call(...args),
    });
  } catch (err) {
    console.error("rateLimit.middleware: تعذّر تفعيل Redis store، رح نستخدم MemoryStore:", err.message);
    return undefined;
  }
}

const sharedStore = buildStore();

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
  store: sharedStore,
});

// حماية عامة أخف على كل الـ API - خط دفاع ثاني ضد أي إساءة استخدام أو DoS بسيط
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
  store: sharedStore,
});

// حماية أشد قليلاً على إعادة تجديد التوكن - أقل تكراراً من الاستخدام العادي للـ API
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
  store: sharedStore,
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
  store: sharedStore,
});

// 🆕 حماية خاصة برفع صورة الوجبة من شات الويب (POST /web-chat/:slug/photo) -
// منفصلة عن publicLeadLimiter (كانت متشاركة معه قبل هيك، ومعرّضة إنها
// تخلص بسرعة من زباين تانيين عالـIP نفسه - مثلاً واي فاي مطعم واحد بيشارك
// فيه عشرات الزباين نفس الـIP العام). هون:
// 1) الحد أعلى بكتير (60 بدل 15) لأنه رفع صور الوجبات استخدام طبيعي
//    ومتكرر جداً (كل زيارة إلها صورة)، مش سلوك مشبوه زي محاولات lead/recover.
// 2) المفتاح slug+IP مش IP بس - عشان زباين منشأة ما ياخدوا من رصيد
//    منشأة تانية على نفس الشبكة، وحتى جوا نفس المنشأة زبون واحد ما يقدر
//    يستهلك حصة زباين تانيين على نفس الـIP بسرعة أكبر من اللازم.
const mealPhotoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req, res) => `${req.params?.slug || "no-slug"}:${ipKeyGenerator(req.ip)}`,
  handler: rateLimitHandler,
  store: sharedStore,
});

module.exports = { loginLimiter, apiLimiter, refreshLimiter, publicLeadLimiter, mealPhotoLimiter };