const mongoose = require("mongoose");

const customerProfileSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },

    // من وين انضاف العميل لهاي المنشأة تحديداً - celebrity_qr وreferral_link
    // لسا ما بينكتبوا من أي مكان بالكود (نظام الإحالة لسا رح ينبني)، بس
    // مضافين هون مسبقاً عشان الـ enum يكون جاهز لما ينبنى.
    source: {
      type: String,
      enum: ["manual_form", "menu_dialog", "whatsapp_bot", "web_chat", "celebrity_qr", "referral_link"],
      required: true,
    },

    // مجموع القيمة يلي صرفها العميل بهاي المنشأة (أساس التصنيف/الترتيب)
    totalSpent: {
      type: Number,
      default: 0,
      min: 0,
    },

    // رصيد النقاط الحالي القابل للاستبدال
    pointsBalance: {
      type: Number,
      default: 0,
      min: 0,
    },
    // مجموع كل النقاط يلي اتكسبت (تاريخياً، حتى لو استبدل جزء منها)
    totalPointsEarned: {
      type: Number,
      default: 0,
      min: 0,
    },

    // تصنيف اختياري يقدر صاحب المطعم يحدده يدوياً أو يُحسب لاحقاً (Bronze, Gold...)
    tier: {
      type: String,
      default: null,
    },

    // شريحة العميل ضمن هاي المنشأة تحديداً - يقدر صاحب المطعم يعدلها يدويًا أو تنحسب تلقائياً
    segment: {
      type: String,
      enum: ["new", "active", "inactive", "at_risk", "lost"],
      default: "new",
    },

    // === تصنيف العميل على مرحلتين (شوف services/classification.service.js) ===

    // المرحلة ١ - تصنيف النشاط: مبني على عدد الزيارات خلال آخر 30 يوم
    // (نافذة متحركة). بيتحسب تلقائياً فقط - ما بينعدّل يدوياً زي segment.
    //   🟢 new        زائر جديد   - أول زيارة إله بحياته بهاي المنشأة
    //   🔵 hesitant   عميل متردد  - 1-4 زيارات بآخر 30 يوم
    //   🟡 active     عميل نشط   - 5-8 زيارات بآخر 30 يوم
    //   🟣 loyal      عميل وفيّ  - 9-12 زيارة بآخر 30 يوم
    //   🟠 ambassador سفير       - أكتر من 12 زيارة بآخر 30 يوم
    activityTier: {
      type: String,
      enum: ["new", "hesitant", "active", "loyal", "ambassador"],
      default: "new",
    },

    // المرحلة ٢ - حالة العميل الحالية (recency): مبنية على عدد الأيام منذ
    // آخر زيارة فعلية، بغض النظر عن activityTier. هاي هي "الحقيقة الحالية"
    // لحالة العميل - مثال: عميل activityTier=ambassador بس آخر زيارة إله
    // من 35 يوم -> recencyStatus=lost، أي إنه مفقود حالياً مش سفير فعلياً.
    //   normal    طبيعي        - زار مؤخراً
    //   at_risk   معرّض للفقد  - ما زار من 14-21 يوم تقريباً رغم نشاطه السابق
    //   lost      مفقود        - ما زار من 30-45 يوم تقريباً
    recencyStatus: {
      type: String,
      enum: ["normal", "at_risk", "lost"],
      default: "normal",
    },

    // آخر مرة انحسب فيها التصنيف (يفيد لمعرفة قدم البيانات المعروضة)
    lastClassifiedAt: {
      type: Date,
      default: null,
    },

    // تفضيلات خاصة بهاي المنشأة (أصناف مفضّلة..) - غير عن preferences العامة بموديل Customer
    favoriteProductIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],

    lastOrderAt: {
      type: Date,
      default: null,
    },

    // عدد الزيارات/عمليات الشراء المسجّلة لهاي المنشأة تحديدًا
    visitsCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // كود عضوية فريد للعميل بهاي المنشأة تحديداً (مثلاً "TB-4582") - بيتولّد
    // تلقائياً أول ما يسجل عن طريق بوت الواتساب، وبيترسل إله كتأكيد انضمام.
    // ملاحظة مهمة: ما بنحط default:null هون قصداً - الفهرس تحت (sparse)
    // بيستثني بس المستندات يلي الحقل فيها "غير موجود أصلاً"، مش يلي قيمته
    // null صراحة. لو حطينا default:null، كل عميل ما إله كود بعد بياخد
    // null صراحة، وبما إنه الفهرس unique، أول عميل تاني بدون كود بيصطدم
    // بأول واحد (نفس قيمة null) وترجع "duplicate key error" فاضحة للزبون.
    membershipCode: {
      type: String,
      trim: true,
    },

    lastPurchaseAt: {
      type: Date,
      default: null,
    },

    // آخر مرة تواصل فيها العميل عبر بوت الواتساب (زيارة، مش بالضرورة شراء) -
    // مختلفة عن lastPurchaseAt يلي مرتبطة بعمليات الشراء الفعلية بس
    lastVisitAt: {
      type: Date,
      default: null,
    },

    // كود الإحالة (ReferralCode.code) يلي انضم العميل عن طريقه، إن وجد -
    // يفيد بتتبع مصدر الوصول الدقيق (أي مشهور بالضبط أو أي عميل أحاله)
    referredByCode: {
      type: String,
      default: null,
      trim: true,
    },
    // مجموع نقاط الإحالة يلي كسبها هاد العميل بصفته "مُحيل" (أصدقاء انضموا
    // عن طريق رابطه الشخصي) - منفصل عن totalPointsEarned العام عشان نقدر
    // نعرض "نقاط الإحالة" لحالها بتوزيع النقاط، شوف getPointsBreakdown
    referralPointsEarned: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

// عميل واحد بس بروفايل واحد لكل منشأة
customerProfileSchema.index({ customerId: 1, establishmentId: 1 }, { unique: true });
// يفيد بترتيب العملاء داخل كل منشأة حسب الأكتر دفعاً
customerProfileSchema.index({ establishmentId: 1, totalSpent: -1 });
// كود العضوية لازم يكون فريد على مستوى المنصة كلها (sparse لأنه ممكن يكون
// null لعملاء انضافوا من مصادر تانية غير بوت الواتساب)
customerProfileSchema.index({ membershipCode: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("CustomerProfile", customerProfileSchema);