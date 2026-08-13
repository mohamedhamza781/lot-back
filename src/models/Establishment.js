const mongoose = require("mongoose");

const establishmentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "اسم المنشأة مطلوب"],
      trim: true,
    },
    // معرف فريد مستخدم بالـ URL تبع المنيو العام: /menu/:slug
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    logoUrl: {
      type: String,
      default: null,
    },
    // اللون الأساسي (Primary Color) لصفحة المنيو العامة تبع هاي المنشأة -
    // بيتحكم فيه صاحب المنشأة من صفحة "المنيو" بالداشبورد، وبيستبدل اللون
    // الأخضر الافتراضي الثابت (#1f4d2b) يلي كان مبرمج بنفس الشكل لكل
    // المنشآت بدون تمييز. لو فاضي (null)، بترجع الواجهة تستخدم الافتراضي.
    menuPrimaryColor: {
      type: String,
      trim: true,
      default: null,
    },
    // نص "نبذة عنا" - بيظهر بصفحة الترحيب وتبويب "نبذة عنا" بشات الويب.
    // اختياري تماماً، صاحب المنشأة بيعدّله من الداشبورد
    aboutText: {
      type: String,
      trim: true,
      default: "",
    },
    // رقم واتساب التوصيل (اختياري) - بيظهر بتبويب "الديلفري" بشات الويب
    // (يلي كان اسمه "نبذة عنا")، بيدوس عليه العميل ويفتحله محادثة واتساب
    // مباشرة مع هاد الرقم للتواصل بخصوص طلب توصيل. صيغة دولية بدون + أو
    // 00 بالبداية (مثلاً 972599123456)
    deliveryWhatsAppNumber: {
      type: String,
      trim: true,
      default: "",
    },
    // نص "عروض/إعلانات" - بيظهر بتبويب "الرئيسية" الجديد بشات الويب، تحت
    // شعار المنشأة مباشرة. منفصل تماماً عن aboutText (نبذة عنا) - هاد خاص
    // بالعروض والإعلانات الترويجية يلي صاحب المنشأة بده يعلن عنها
    promoText: {
      type: String,
      trim: true,
      default: "",
    },
    // استهداف نص العروض/الإعلانات (promoText) فوق: "all" = يظهر لكل عملاء
    // المنشأة (السلوك الافتراضي القديم)، "selected" = يظهر بس للعملاء
    // المحددين بـpromoTextCustomerIds تحت (صاحب المنشأة بيختارهم من الداشبورد)
    promoTextAudience: {
      type: String,
      enum: ["all", "selected"],
      default: "all",
    },
    // قائمة العملاء المستهدفين - بتتجاهل تماماً لو promoTextAudience = "all"
    promoTextCustomerIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Customer" }],
      default: [],
    },
    // مساحة إعلانية - صورة بانر يرفعها صاحب المطعم بنفسه، بتظهر بمكان قسم
    // "اطلب أونلاين" بصفحة المنيو العامة (بدل المحتوى الثابت الافتراضي)
    adBannerUrl: {
      type: String,
      default: null,
    },

    // إعدادات الفوتر بصفحة المنيو العامة - يتحكم فيها صاحب المنشأة بالكامل
    // (بدل القيم الافتراضية الثابتة يلي كانت مبرمجة جوا الكومبوننت نفسه)
    footerConfig: {
      phone: { type: String, trim: true, default: null },
      email: { type: String, trim: true, default: null },
      hours: { type: String, trim: true, default: null },
      socialLinks: {
        instagram: { type: String, trim: true, default: null },
        facebook: { type: String, trim: true, default: null },
        tiktok: { type: String, trim: true, default: null },
      },
    },
    city: {
      type: String,
      trim: true,
    },
    address: {
      type: String,
      trim: true,
    },
    // رقم واتساب البزنس تبع المطعم (للتواصل الصادر منه إذا احتاج)
    whatsappNumber: {
      type: String,
      trim: true,
    },

    // بوت واتساب خاص بهاي المنشأة تحديداً (وضع "لكل منشأة رقمها" - شوف
    // PlatformSettings.whatsappMode). مستقل تماماً عن whatsappConfig تحت
    // (يلي لواتساب بزنس الرسمي من ميتا، غير مستخدم حالياً بالبوت)
    ownWhatsApp: {
      enabled: { type: Boolean, default: false }, // ربط رقمه الخاص وشغّال فعلياً
      phoneNumber: { type: String, default: null, trim: true }, // الرقم الفعلي بعد الاتصال
    },

    // رقم واتساب منفصل تماماً عن رقم البوت - للتواصل اليدوي بس من الداشبورد
    // (تأكيد استبدال نقاط، رسالة مخصّصة...). ما بيشتغل عليه أي منطق بوت
    // أوتوماتيكي إطلاقاً - أي رد من العميل عليه بيوصل كإشعار بالداشبورد بس
    manualWhatsApp: {
      enabled: { type: Boolean, default: false },
      phoneNumber: { type: String, default: null, trim: true },
    },

    // إعدادات WhatsApp Business Cloud API الرسمي من Meta (خاصة بهاي المنشأة)
    whatsappConfig: {
      phoneNumberId: { type: String, trim: true, default: null }, // Meta phone_number_id
      wabaId: { type: String, trim: true, default: null }, // WhatsApp Business Account id
      // التوكن نفسه ما بينخزن هون بنص صريح - بيتخزن مشفّر أو بمخزن أسرار (Secret Manager)
      // وهون منخزن بس مرجع/اسم السر. شوف WHATSAPP_SETUP.md
      accessTokenRef: { type: String, trim: true, default: null },
      welcomeMessageTemplate: { type: String, trim: true, default: null },
      isVerified: { type: Boolean, default: false },
    },

    // إعدادات ديالوغ المنيو العام (اللي بيجمع بيانات العميل مقابل سحب/هدية)
    menuDialogConfig: {
      enabled: { type: Boolean, default: true },
      title: { type: String, default: "ادخل السحب واربح!" },
      description: { type: String, default: "" },
      giftName: { type: String, default: "" }, // اسم الهدية يلي بيحددها صاحب المطعم
    },

    // نقاط بوت الواتساب التلقائية (قابلة للتعديل من صاحب المنشأة بالداشبورد) -
    // تُمنح تلقائياً بمراحل رحلة العميل عبر البوت (تسجيل، صورة وجبة، تقييم)
    engagementPoints: {
      signup: { type: Number, default: 50, min: 0 }, // عند إتمام التسجيل لأول مرة
      visit: { type: Number, default: 20, min: 0 }, // عند كل زيارة جديدة بعد الأولى (فوري، وقت الترحيب بالعودة)
      mealPhoto: { type: Number, default: 10, min: 0 }, // عند إرسال صورة الوجبة
      rating: { type: Number, default: 5, min: 0 }, // عند إرسال تقييم/رأي بالتجربة (تقييم إيجابي: ٣-٥)
      complaint: { type: Number, default: 5, min: 0 }, // عند إرسال شكوى/تقييم سلبي (١-٢ من ٥) - تعويض لتشجيع العميل يبلغ عن مشكلته بدل ما يسكت ويروح
      referral: { type: Number, default: 20, min: 0 }, // نقاط تُمنح للعميل "المُحيل" كل ما صديق ينضم عن طريق رابط/كود الإحالة الخاص فيه
    },

    // إعدادات توقيت بوت الواتساب/شات الويب (قابلة للتعديل من صاحب المنشأة
    // بالداشبورد) - شوف followUp.service.js (getStallReminderMinutes)
    botTimings: {
      // كم دقيقة نستنى قبل ما نعيد نفس السؤال لو العميل ما رد - شوف
      // stall_reminder بـfollowUp.service.js. الافتراضي 7 دقايق
      stallReminderMinutes: { type: Number, default: 7, min: 1, max: 120 },
    },

    // نص إشعار Push التلقائي (رسالة جديدة/تذكير) - قابل للتخصيص من صاحب
    // المنشأة بالداشبورد بدل ما يكون ثابت بالكود لكل المنشآت. شوف
    // whatsapp.service.js (sendMessage) وين بينستخدم فعلياً
    notificationSettings: {
      newMessageTitle: { type: String, trim: true, maxlength: 60, default: "عندك رسالة جديدة 🔔" },
    },

    // حالة الاشتراك بالـ SaaS (يفيد السوبر أدمن لإدارة الحسابات)
    subscriptionStatus: {
      type: String,
      enum: ["trial", "active", "suspended", "cancelled"],
      default: "trial",
    },

    // خطة الاشتراك (تجريبي/أساسي/احترافي) - تصنيف تجاري منفصل عن subscriptionStatus
    plan: {
      type: String,
      enum: ["تجريبي", "أساسي", "احترافي"],
      default: "تجريبي",
    },

    // إيقاف مؤقت لسلسلة رسائل المتابعة التلقائية (طلب صورة الوجبة → اسم
    // الأكلة → طلب تقييم → سؤال "خلصت زيارتك؟" → ملخص الزيارة) بس لعملاء
    // شات الويب تحديداً - ما بيأثر إطلاقاً على بوت واتساب الحقيقي (شوف
    // فحص msg._isWebChat جنب استخدامها بـ whatsapp.service.js). لما يكون
    // مفعّل (true)، أول رسالة بس بتنبعت (تأكيد التسجيل، أو رسالة الترحيب
    // بالزيارة الجديدة لعميل راجع) وبتوقف السلسلة عند هيك - مفيد لفترة
    // تجريبية قصيرة بدون ما تحتاج تعطيل الكود نفسه أو تلمس بوت الواتساب
    webChatFollowUpsPaused: {
      type: Boolean,
      default: false,
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Establishment", establishmentSchema);