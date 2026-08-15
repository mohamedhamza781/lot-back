// خدمة جدولة رسائل المتابعة التلقائية برحلة العميل عبر بوت الواتساب.
// الرحلة الكاملة (حسب القالب المعتمد):
//   1) ترحيب + طلب الاسم (فوري، بملف whatsapp.service.js مباشرة)
//   2) تأكيد التسجيل + كود العضوية + نقاط التسجيل (فوري)
//   3) طلب صورة الوجبة (بعد PHOTO_REQUEST_DELAY_MS)
//   4) شكر + نقاط الصورة (فوري بعد ما يبعت الصورة - مش مجدول)، وفوراً بعدها
//      طلب اسم الأكلة (نفس هيكلية رسالة طلب الصورة) - الجلسة بتنتقل لحالة
//      "awaiting_meal_name" وبتاخد نفس آلية تذكير "لسا ما جاوبت"
//   4.5) لو العميل ما رد باسم الأكلة رغم كل التذكيرات، بيتحلل اسم/تصنيف
//        الأكلة تلقائياً بالذكاء الاصطناعي من الصورة (بدل ما تضيع الرحلة) -
//        نفس التحليل بيتصير فوراً لو رد العميل بنفسه باسمها
//   5) طلب تقييم/رأي بالتجربة (بعد RATING_REQUEST_DELAY_MS من اسم الأكلة)
//   6) سؤال "هل انتهت زيارتك؟" (بعد VISIT_END_CHECK_DELAY_MS من التقييم)
//   7) ملخص الزيارة النهائي (فوري بعد ما يأكد العميل إنه خلص)
//
// ✅ رجّعنا القيم لواقعية (بعد ما رقم البوت اتحظر من واتساب أثناء التجريب -
// الإيقاع السريع يلي كان قبل هيك (رسالة كل دقيقة، فحص كل 15 ثانية، تذكير
// كل دقيقة لـ 5 مرات) نمط كلاسيكي لسلوك بوت/سبام بنظر أنظمة كشف واتساب،
// وهاد على الأغلب كان من أسباب الحظر. لازم أي رقم جديد يشتغل بإيقاع قريب
// من إيقاع إنسان حقيقي بيرد على رسائل، مش رسالة كل دقيقة بالضبط.
// ✅ رجّعنا القيم للإنتاج (بالدقايق) بتاريخ 2026-08-09 قبل نزول تجربة
// العميل - طلب التقييم وسؤال "خلصت زيارتك؟" صارو 15 دقيقة بدل 20
// (بطلب العميل)، والباقي رجع لقيمته الأصلية.
const PHOTO_REQUEST_DELAY_MS = 15 * 60 * 1000; // 15 دقيقة (رجّعت من قيمة التجربة 20 ثانية)
const MEAL_NAME_AI_FALLBACK_DELAY_MS = 20 * 1000; // 20 ثانية - ما عاد فيه انتظار رد عميل، الذكاء الاصطناعي بيحلل الصورة مباشرة بعد شوي من استلامها
const RATING_REQUEST_DELAY_MS = 15 * 60 * 1000; // 15 دقيقة (كانت أصلاً 20 دقيقة، قلّلناها بطلب العميل)
const VISIT_END_CHECK_DELAY_MS = 15 * 60 * 1000; // 15 دقيقة (كانت أصلاً 20 دقيقة، قلّلناها بطلب العميل)

// 🩹 [جديد] فترة "الديباونس" لرد العميل على سؤال التقييم/الملاحظات - لما
// يرد أول رسالة، منستنى هاي المدة قبل ما نعتبر ردّه مكتمل ونرسل رسالة
// الشكر/النقاط. لو بعت رسالة إضافية بهاي الأثناء (زي ما بيصير كتير -
// رسالة قصيرة الأول وبعدها تفاصيل)، منجمعها مع الأولى ومنرجع نأجل
// التنفيذ من جديد نفس المدة. 45 ثانية كافية تلحق رسايل متتالية بدون ما
// تخلي العميل يستنى كثير رسالة "شكراً لكم".
const RATING_DEBOUNCE_MS = 45 * 1000;

// تذكير "لسا ما جاوبت" - لو العميل وقف بمنتصف أي خطوة (ما رد على آخر سؤال
// من البوت) لمدة أطول من هاي المهلة، البوت بيعيد بعتلها نفس رسالته
// الأصلية بالحرف (تذكير)، وبيضل يكررها لحد ما يرد - مش بيعدي
// عالسؤال يلي بعده أبداً لحد ما يجاوب على هاد وحده.
// ⚠️ TESTING_MODE مؤقت للتجربة - لما true، بيتجاهل إعداد كل منشأة
// (botTimings.stallReminderMinutes بالداشبورد) وبيستخدم قيمة تجريبية
// سريعة موحدة لكل المنشآت (TESTING_STALL_REMINDER_MS). خليها false قبل
// الإطلاق عشان كل منشأة تاخذ فعلياً الرقم يلي صاحبها حاطه بالداشبورد
// (صفحة الفروع → "مدة تذكير البوت") بدل القيمة التجريبية.
const TESTING_MODE = false;
const TESTING_STALL_REMINDER_MS = 20 * 1000;
const DEFAULT_STALL_REMINDER_MINUTES = 5; // لو المنشأة ما حددت قيمة بعد بالداشبورد

// بترجع مدة التذكير الفعلية (بالميلي ثانية) لمنشأة معيّنة - من إعدادها
// المحفوظ بالداشبورد (Establishment.botTimings.stallReminderMinutes)،
// أو القيمة الافتراضية لو ما حددت شي بعد، أو قيمة التجربة الموحدة لو
// TESTING_MODE مفعّلة
async function getStallReminderDelayMs(establishmentId) {
  if (TESTING_MODE) return TESTING_STALL_REMINDER_MS;
  try {
    const { Establishment } = require("../models");
    const establishment = await Establishment.findById(establishmentId).select("botTimings").lean();
    const minutes = establishment?.botTimings?.stallReminderMinutes;
    if (typeof minutes === "number" && minutes > 0) return minutes * 60 * 1000;
  } catch (err) {
    console.error("followUp.service: تعذّر جلب مدة التذكير من إعدادات المنشأة:", err.message);
  }
  return DEFAULT_STALL_REMINDER_MINUTES * 60 * 1000;
}

// أقصى عدد مرات نكرر فيها نفس التذكير قبل ما نستسلم ونوقف - حماية من إنه
// نظل نبعت لنفس الرقم للأبد لو حظر البوت أو تجاهله تماماً (سلوك زي هيك
// شبيه بالسبام من ناحية واتساب وممكن يعرّض الحساب لتقييد إضافي)
const MAX_STALL_REPEATS = 3;

const CHECK_INTERVAL_MS = 60 * 1000; // دقيقة (رجّعت من قيمة التجربة 5 ثواني)

// بتضيف تفاوت عشوائي (± النسبة المحددة) لأي مهلة زمنية - عشان مع ٢٠٠
// زائر باليوم ما يصير عندنا مئات الرسائل بتتبعت بفاصل ثابت طابقي (15:00
// دقيقة بالظبط، 20:00 دقيقة بالظبط...) لكل عميل، وهاد نمط رتيب جداً
// وسهل الاكتشاف آلياً. كل عميل هلق بياخذ توقيت مختلف شوي عن الثاني.
function withJitter(baseMs, pct = 0.2) {
  const delta = baseMs * pct;
  return Math.round(baseMs + (Math.random() * 2 - 1) * delta);
}

// إعادة محاولة إرسال متابعة فشلت مرة (شوف الشرح جنب catch بـ processDueFollowUps)
const MAX_SEND_RETRIES = 3;
const SEND_RETRY_DELAY_MS = 30 * 1000; // 30 ثانية بين كل محاولة وإلي بعدها

let intervalHandle = null;
let sendMessageFn = null; // بتتحقن من whatsapp.service.js عشان نتفادى circular require

function configure({ sendMessage }) {
  sendMessageFn = sendMessage;
}

// بتتنادى بعد ما نبعت رسالة تأكيد التسجيل (جديد أو رجوع) - بتجدول طلب صورة الوجبة.
// "baseAt" (اختياري): اللحظة يلي لازم نحسب الـ15 دقيقة ابتداءً منها - افتراضياً
// دلوقتي (Date.now())، بس بمسار التسجيل الجديد (اسم/رقم) بنمرر لحظة "قراءة
// QR" الفعلية (أول تواصل) بدل هيك، عشان وقت تعبئة الفورم ما يأخر الرسالة عن
// الـ15 دقيقة المتفق عليها من لحظة المسح - شوف qrScannedAt بـWhatsAppSession
async function schedulePhotoRequest({ customerId, establishmentId, waId, baseAt }) {
  const { VisitFollowUp } = require("../models");
  const base = baseAt instanceof Date && !Number.isNaN(baseAt.getTime()) ? baseAt : new Date();
  const scheduledAt = new Date(base.getTime() + withJitter(PHOTO_REQUEST_DELAY_MS));
  await VisitFollowUp.create({
    customerId,
    establishmentId,
    waId,
    type: "meal_photo_request",
    scheduledAt,
  });
  console.log(`followUp.service: جدولت طلب صورة الوجبة لـ ${waId} الساعة ${scheduledAt.toLocaleTimeString("ar")}`);
}

// بتتنادى فوراً بعد ما نستلم صورة الوجبة ونسأل عن اسمها - بتجدول التخمين
// الاحتياطي بالذكاء الاصطناعي لو العميل ما رد خلال المهلة
async function scheduleMealNameFallback({ customerId, establishmentId, waId, mealPhotoId }) {
  const { VisitFollowUp } = require("../models");
  await VisitFollowUp.create({
    customerId,
    establishmentId,
    waId,
    type: "meal_name_ai_fallback",
    mealPhotoId,
    scheduledAt: new Date(Date.now() + withJitter(MEAL_NAME_AI_FALLBACK_DELAY_MS)),
  });
}

// بتتنادى لما العميل يرد باسم الأكلة بنفسه - بتلغي أي تخمين AI مجدول لسا
// معلّق، عشان ما نبعتله رسالة تقييم مرتين أو نستبدل اسمه باسم AI بالغلط
async function cancelPendingMealNameFallback(waId) {
  const { VisitFollowUp } = require("../models");
  await VisitFollowUp.updateMany(
    { waId, type: "meal_name_ai_fallback", status: "pending" },
    { $set: { status: "cancelled" } }
  );
}

// بتتنادى بعد ما ياخد اسم الأكلة (من العميل أو AI) - بتجدول طلب التقييم
async function scheduleRatingRequest({ customerId, establishmentId, waId }) {
  const { VisitFollowUp } = require("../models");
  await VisitFollowUp.create({
    customerId,
    establishmentId,
    waId,
    type: "rating_request",
    scheduledAt: new Date(Date.now() + withJitter(RATING_REQUEST_DELAY_MS)),
  });
}

// 🩹 [جديد] بتتنادى من handleRatingResponse (whatsapp.service.js) كل مرة
// يوصل رد من العميل وهو بحالة "awaiting_rating" - بتجمع نصه مع أي رد سابق
// وصل بنفس فترة الديباونس (لو في)، وبتأجل التنفيذ الفعلي (finalizeRating)
// RATING_DEBOUNCE_MS من جديد. يعني كل رسالة جديدة توصل بهاي الفترة بترجع
// تأجل الموعد وتنضم للنص المجمّع - وبس لما يهدأ ولا توصل رسالة إضافية
// خلال المهلة، التنفيذ الفعلي بيصير.
async function scheduleRatingFinalize({ customerId, establishmentId, waId, text }) {
  const { VisitFollowUp } = require("../models");
  const existing = await VisitFollowUp.findOne({ waId, type: "rating_finalize", status: "pending" });
  const combinedText = existing?.ratingText ? `${existing.ratingText}\n${text}` : text;
  const scheduledAt = new Date(Date.now() + RATING_DEBOUNCE_MS);
  if (existing) {
    await VisitFollowUp.updateOne({ _id: existing._id }, { $set: { ratingText: combinedText, scheduledAt } });
  } else {
    await VisitFollowUp.create({
      customerId,
      establishmentId,
      waId,
      type: "rating_finalize",
      ratingText: combinedText,
      scheduledAt,
    });
  }
}

// بتتنادى بعد ما نستلم التقييم - بتجدول سؤال "هل انتهت زيارتك؟"
async function scheduleVisitEndCheck({ customerId, establishmentId, waId }) {
  const { VisitFollowUp } = require("../models");
  await VisitFollowUp.create({
    customerId,
    establishmentId,
    waId,
    type: "visit_end_check",
    scheduledAt: new Date(Date.now() + withJitter(VISIT_END_CHECK_DELAY_MS)),
  });
}

// 🩹 [جديد] بترجع مدة "نافذة الزيارة" بالميلي ثانية - نفس القيمة يلي
// whatsapp.service.js بيستخدمها (handleReturnVisit) عشان يقرر إذا مسح QR
// جديد لازم يُحسب "زيارة جديدة" منفصلة أو لسا جزء من نفس الزيارة الحالية.
// نقلناها هون (مكان واحد) بدل ما تتكرر بملفين، عشان القيمتين يضلوا متطابقتين
// دايماً مهما اتغيّر متغير البيئة - whatsapp.service.js بيستدعي هاي الدالة
// بدل ما يحسبها لحاله.
// ⚠️ نفس ملاحظة NEW_VISIT_COOLDOWN_MINUTES يلي كانت بـwhatsapp.service.js:
// متغير بيئة للتجربة بس (بالدقايق، لتجربة "زيارة جديدة" بسرعة بدل ما نستنى
// 12 ساعة) - **لازم يتشال من الـ.env قبل نزول التجربة الفعلية للعميل**،
// وإلا أي عميل رح يقدر ياخذ زيارة جديدة (ونقاطها) بفاصل قصير جداً.
function getVisitWindowMs() {
  const VISIT_WINDOW_HOURS_DEFAULT = 12;
  return process.env.NEW_VISIT_COOLDOWN_MINUTES
    ? Number(process.env.NEW_VISIT_COOLDOWN_MINUTES) * 60 * 1000
    : process.env.VISIT_WINDOW_HOURS
    ? Number(process.env.VISIT_WINDOW_HOURS) * 60 * 60 * 1000
    : VISIT_WINDOW_HOURS_DEFAULT * 60 * 60 * 1000;
}

// 🩹 [جديد] كم وقت قبل نهاية نافذة الـ12 ساعة نبعت "ملخص الزيارة" تلقائياً
// لو العميل ما أكد صراحة إنه خلص (شوف scheduleVisitAutoClose تحت) - نص
// ساعة افتراضياً ("قبل انتهاء النافذة بشوي" بالظبط زي ما اتفقنا)
const AUTO_CLOSE_BEFORE_WINDOW_MS = 30 * 60 * 1000; // نص ساعة

// 🩹 [جديد] بتتنادى فوراً لحظة ما تُحسب الزيارة (تسجيل جديد أو زيارة راجعة،
// شوف handleReturnVisit/completeFirstVisitRegistration بـwhatsapp.service.js)
// - بتجدول "إغلاق تلقائي" للزيارة (نفس رسالة ملخص النقاط النهائي) قبل ما
// تنتهي نافذة الـ12 ساعة بنص ساعة تقريباً. الهدف: لو العميل ما رد على
// سلسلة الرسائل كلها (أو رد على بعضها وطنّش الباقي) وما أكد صراحة "خلصت
// زيارتي"، منبعتله بروحنا ملخص نقاطه قبل ما تفتح نافذة زيارة جديدة (يقدر
// يمسح QR من جديد بعد 12 ساعة بغض النظر) - وهاد كمان بيسهّل رصد مين فعلياً
// تفاعل مع الرسائل عشان نتواصل معه، بدل ما تضيع الزيارة بصمت لو ما جاوب
// "نعم" أبداً.
async function scheduleVisitAutoClose({ customerId, establishmentId, waId }) {
  const { VisitFollowUp } = require("../models");
  const delayMs = Math.max(getVisitWindowMs() - AUTO_CLOSE_BEFORE_WINDOW_MS, 60 * 1000); // حد أدنى دقيقة (احتياط لو نافذة تجريبية قصيرة جداً)
  const scheduledAt = new Date(Date.now() + delayMs);
  await VisitFollowUp.create({
    customerId,
    establishmentId,
    waId,
    type: "visit_auto_close",
    scheduledAt,
  });
  console.log(`followUp.service: جدولت إغلاق تلقائي لزيارة ${waId} الساعة ${scheduledAt.toLocaleString("ar")} (لو ما أكد إنه خلص قبلها)`);
}

// 🩹 [جديد] بتتنادى لما العميل يأكد صراحة إنه خلص زيارته (رد "نعم" على
// "هل انتهت زيارتك؟") - بتلغي الإغلاق التلقائي المجدول، عشان ما يوصله
// نفس ملخص النقاط مرتين (مرة فورية من رده، ومرة تانية تلقائية بعد ساعات)
async function cancelPendingVisitAutoClose(waId) {
  const { VisitFollowUp } = require("../models");
  await VisitFollowUp.updateMany(
    { waId, type: "visit_auto_close", status: "pending" },
    { $set: { status: "cancelled" } }
  );
}

// 🩹 [جديد] المنطق المشترك لإرسال "ملخص الزيارة النهائي" (نقاط التسجيل +
// الصورة + التقييم + الإجمالي + الرصيد الحالي) وإغلاق الزيارة بقاعدة
// البيانات - مستخدم من مكانين: (1) handleVisitEndResponse بـwhatsapp.service.js
// لما العميل يأكد صراحة "نعم خلصت"، و(2) هون تحت (processDueFollowUps) لما
// يوصل موعد الإغلاق التلقائي وما كان أكد بعد. مركزين المنطق بمكان واحد
// عشان نص الرسالة يضل متطابق تماماً بالحالتين.
async function finalizeVisit({ customerId, establishmentId, waId }) {
  const { Customer, Establishment, CustomerProfile, BotVisit, WhatsAppSession } = require("../models");
  const { formatPoints } = require("./whatsapp.service");

  const botVisit = await BotVisit.findOne({ waId, establishmentId, status: "active" }).sort({ createdAt: -1 });
  // ما في زيارة فعالة أصلاً (مثلاً اتقفلت قبل هيك، أو انلغت) - ما في شي
  // نسكّره، منتجاهل بصمت
  if (!botVisit) return;

  const customer = customerId
    ? await Customer.findById(customerId)
    : await Customer.findOne({ waId });
  const establishment = await Establishment.findById(establishmentId);
  const profile = customer
    ? await CustomerProfile.findOne({ customerId: customer._id, establishmentId })
    : null;

  const signupPoints = botVisit.signupPoints || 0;
  const mealPhotoPoints = botVisit.mealPhotoPoints || 0;
  const ratingPoints = botVisit.ratingPoints || 0;
  const totalThisVisit = signupPoints + mealPhotoPoints + ratingPoints;

  const lines = [`${customer?.name || ""} | 😉`, "", "انتهت زيارتك بنجاح", "ملخص زيارتك اليوم", ""];
  if (signupPoints) lines.push(`⭐ نقاط التسجيل: *${formatPoints(signupPoints)}*`);
  if (mealPhotoPoints) lines.push(`⭐ نقاط الصورة: *${formatPoints(mealPhotoPoints)}*`);
  if (ratingPoints) lines.push(`⭐ نقاط التقيم: *${formatPoints(ratingPoints)}*`);
  lines.push("");
  lines.push(`🎯 إجمالي النقاط المكتسبة:`);
  lines.push(`لهذه الزيارة *${formatPoints(totalThisVisit)} نقطة*`);
  lines.push("");
  lines.push(`💰 رصيدك الحالي:`);
  lines.push(`*${formatPoints(profile?.pointsBalance ?? totalThisVisit)} نقطة*`);
  lines.push("");
  lines.push(
    `نتطلع لرؤيتك قريباً في ${establishment?.name || "مجتمعنا"} في الزيارة الثانية كل زيارة جديدة تقربكـــ من *مزايا أكثر ومكافآت أكبر*`
  );
  lines.push("");
  lines.push(`*مجتمع ${establishment?.name || ""}* ™️`);

  if (sendMessageFn) {
    await sendMessageFn(waId, lines.join("\n"), establishmentId);
  }

  botVisit.status = "completed";
  botVisit.endedAt = new Date();
  await botVisit.save();

  await WhatsAppSession.findOneAndUpdate(
    { waId },
    { waId, establishmentId: null, state: "idle", lastMessageAt: new Date() },
    { upsert: true }
  );
}

// بتتنادى كل مرة نسأل فيها العميل سؤال وننتظر رده (أي حالة awaiting_*) -
// بتجدول تذكير لطيف لو ضل واقف بدون رد لمدة STALL_REMINDER_DELAY_MS.
// "state" هون هو حالة الجلسة (awaiting_name، awaيting_photo...) عشان نعرف
// وقت التنفيذ شو بالضبط لازم نذكّره فيه.
// "repeatCount" بيعد كم مرة تكرر هاد التذكير لحد هلق - عشان نوقف نهائياً
// بعد MAX_STALL_REPEATS مرة ولا نضل نزعج نفس الرقم للأبد لو ما رد خالص
// (نفس نمط السلوك يلي واتساب بيشوفه سبام/إزعاج ويقيّد الحساب على أساسه)
async function scheduleStallReminder({ customerId, establishmentId, waId, state, message, repeatCount = 0, mealPhotoId = null, webChatMessageId = null }) {
  if (repeatCount >= MAX_STALL_REPEATS) return; // بلّشنا نكفي - ما منزعجه أكتر

  const { VisitFollowUp } = require("../models");
  // منشيل أي تذكير معلّق سابق لنفس الرقم قبل ما نجدول واحد جديد - عشان ما
  // يتراكموا فوق بعض لو انتقل العميل من سؤال لسؤال بسرعة
  await VisitFollowUp.updateMany(
    { waId, type: "stall_reminder", status: "pending" },
    { $set: { status: "cancelled" } }
  );
  const delayMs = await getStallReminderDelayMs(establishmentId);
  await VisitFollowUp.create({
    customerId,
    establishmentId,
    waId,
    type: "stall_reminder",
    stallState: state,
    stallMessage: message,
    stallRepeatCount: repeatCount,
    // 🆕 [تذكير شات الويب] معرّف رسالة WebChatMessage الأصلية - null
    // لعملاء واتساب الحقيقيين دايماً (بيضلوا ياخدوا السلوك القديم: إعادة
    // إرسال نفس نص الرسالة) - شوف processDueFollowUps تحت
    stallMessageId: webChatMessageId || null,
    // مستخدمة بس لما stallState يكون "awaiting_meal_name" - عشان لو العميل
    // ما رد بعد كل التذكيرات، منوقف عندها ونستنى جوابه بدل ما ننتقل لطلب
    // التقييم بدونه (شوف processDueFollowUps تحت)
    mealPhotoId,
    scheduledAt: new Date(Date.now() + withJitter(delayMs)),
  });
}

// بتتنادى فور ما العميل يرد (بشكل صحيح) على أي سؤال معلّق - بتلغي أي
// تذكير "لسا ما جاوبت" مجدول إله، عشان ما يوصله تذكير على سؤال خلص
// جاوب عليه أصلاً
async function cancelPendingStallReminder(waId) {
  const { VisitFollowUp } = require("../models");
  await VisitFollowUp.updateMany(
    { waId, type: "stall_reminder", status: "pending" },
    { $set: { status: "cancelled" } }
  );
}

const MESSAGES = {
  meal_photo_request: ({ customerName, estName }) =>
    `${customerName} 🌿✨ \n` +
    `على الأكيد قمتم بـ اختيار *الوجبة*\n\n` +
    `لزيادة عدد نقاطكم في \n` +
    `المجتمع شاركنــــــا 👇🏻\n\n` +
    `* صورة الوجبة  🌮 \n\n` +
    `*ملاحظة*\n` +
    `كـل ما كانت الصورة احترافية أكثر وتبرز تفاصيــــل وجــمال \n` +
    `الوجبــــة تزيد من فرصـــــــــة حصولكم على *نقاط أعلى* \n\n\n` +
    `في انتظار الصورة لا تنسى \n` +
    `صورة مميزة يعني نقاط *أعلى وأكثر*`,
  meal_name_request: () => `ما هو إسم الوجبة الموجودة في الصورة 🌮 ؟`,
  rating_request: ({ customerName }) =>
    `${customerName} 🌿🌹 \n` +
    `لضمان تجربة فاعلة وحقيقة \n` +
    `أخبرنا كيف كانت تجربتكــــ\n` +
    `اليوم ؟! \n\n\n` +
    `* هل هُناك أي ملاحظات \n` +
    `* هل هُناك أي شـــــكاوي\n` +
    `* هل هُناك أي مـقترحات \n\n\n` +
    `شاكرين لكم وقتكم الثمين لكن مشاركتكم مهمة\n` +
    `*لضمان جودة أعلى وخدمــة أفضل*`,
  visit_end_check: ({ customerName, estName }) =>
    `${customerName} !،.\n` +
    `هل انتهت زيارتكـ لمطعم \n` +
    `${estName} لهذا اليوم؟! \n\n` +
    `أخبرني فور إنتهاء الزيارة\n` +
    `بكلمة *نعم* 🌹🫡`,
};

// 🩹 [جديد] رسالة التذكير القصيرة المستقلة - بتنبعت لعملاء واتساب الحقيقيين
// (مش شات الويب) بدل ما نعيد بعت نص الرسالة الأصلية بالحرف من جديد. هيك
// العميل بياخد إشعار خفيف تحت آخر رسالة ما جاوب عليها، بدون ما يشوف نفس
// الرسالة الطويلة (طلب الصورة مثلاً) تتكرر من جديد بالمحادثة.
const STALL_REMINDER_TEXT = "؟!";

const STATE_BY_TYPE = {
  meal_photo_request: "awaiting_photo",
  rating_request: "awaiting_rating",
  visit_end_check: "awaiting_visit_end",
};

// 🩹 [إصلاح - وقف عند آخر تذكير، بدون تخمين AI] بناءً على طلبين صريحين
// متتاليين:
// 1) اسم الأكلة يجي حصراً من رد العميل الفعلي (handleMealNameResponse
//    فوق) - ما في تخمين بالذكاء الاصطناعي من الصورة كبديل إطلاقاً.
// 2) لو ما رد رغم كل التذكيرات المتفق عليها (MAX_STALL_REPEATS)، ما بدنا
//    ننتقل لأي خطوة تانية (زي طلب التقييم) من غير جواب فعلي منه - الجلسة
//    بتضل واقفة عند "awaiting_meal_name" (شوف processDueFollowUps تحت)
//    لحد ما يرد بأي وقت، وقتها بس الرحلة بتكمل طبيعي.
// دالة aiService.guessMealFromImage نفسها تركناها موجودة بـai.service.js
// (لو احتجناها بالمستقبل)، بس ما عاد في أي استدعاء إلها بالمشروع كامل.

async function processDueFollowUps() {
  const { VisitFollowUp, WhatsAppSession, Customer, Establishment } = require("../models");

  const due = await VisitFollowUp.find({
    status: "pending",
    scheduledAt: { $lte: new Date() },
  }).limit(50); // حماية بسيطة لو تراكم عدد كبير دفعة وحدة

  if (due.length > 0) {
    console.log(`followUp.service: لقيت ${due.length} متابعة مستحقة (${due.map((f) => f.type).join(", ")})`);
  }

  for (const followUp of due) {
    try {
      if (followUp.type === "meal_name_ai_fallback") {
        // 🩹 [إصلاح - وقف عند آخر تذكير] هاد النوع ما عاد يُجدول من جديد
        // إطلاقاً (شوف الشرح تحت بـstall_reminder) - مُبقى هون بس دفاعياً
        // لأي متابعة قديمة كانت أصلاً معلّقة بقاعدة البيانات من قبل. بنفس
        // مبدأ عدم الانتقال لأي خطوة بدون جواب فعلي من العميل، منلغيها هون
        // بس بدون ما نكمل الرحلة تلقائياً (لا AI ولا تخمين ولا طلب تقييم) -
        // لو العميل يرد لاحقاً باسم الأكلة، الرحلة رح تكمل عادي من
        // handleMealNameResponse نفسه.
        await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "cancelled" } });
        continue;
      }

      if (followUp.type === "visit_auto_close") {
        // 🩹 [جديد] وصل موعد "الإغلاق التلقائي" (قبل نهاية نافذة الـ12 ساعة
        // بشوي) - finalizeVisit نفسها بتتأكد إنه لسا في زيارة فعالة (لو
        // كان أصلاً أكد "نعم" قبل هيك، cancelPendingVisitAutoClose بيكون
        // ألغى هاي المتابعة أصلاً فما توصل لهون، بس finalizeVisit كمان
        // بتتحقق دفاعياً بحال صار سباق توقيت)
        await finalizeVisit({
          customerId: followUp.customerId,
          establishmentId: followUp.establishmentId,
          waId: followUp.waId,
        });
        await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "sent", sentAt: new Date() } });
        continue;
      }

      if (followUp.type === "rating_finalize") {
        // 🩹 [جديد] وصلت فترة الديباونس بدون رسالة إضافية من العميل - يعني
        // ردّه صار مكتمل، هلق منعالج فعلياً (نقاط + شكوى/شكر + جدولة سؤال
        // نهاية الزيارة). لو الجلسة تغيّرت من awaiting_rating بالأثناء
        // (مثلاً جلسة اتصفّرت من مكان تاني)، منتجاهل بصمت - نفس منطق
        // meal_photo_request فوق.
        const session = await WhatsAppSession.findOne({ waId: followUp.waId });
        if (session && session.state === "awaiting_rating") {
          const { finalizeRating } = require("./whatsapp.service");
          await finalizeRating({
            customerId: followUp.customerId,
            establishmentId: followUp.establishmentId,
            waId: followUp.waId,
            text: followUp.ratingText || "",
          });
        }
        await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "sent", sentAt: new Date() } });
        continue;
      }

      if (followUp.type === "stall_reminder") {
        // منبعت نفس رسالة البوت الأصلية بالحرف (تذكير) بس لو العميل لسا
        // فعلياً واقف بنفس السؤال (ما رد ولا تغيّرت حالة جلسته من وقت ما
        // جدولنا التذكير) - وبعدها منجدول تذكير تاني بعد دقيقة، لحد أقصى
        // MAX_STALL_REPEATS مرة (مش للأبد - حماية من سلوك يشبه السبام)
        const session = await WhatsAppSession.findOne({ waId: followUp.waId });
        if (session && session.state === followUp.stallState && followUp.stallMessage) {
          // 🆕 [تذكير شات الويب] عميل شات ويب وعنا معرّف رسالة أصلية
          // نربط عليها العلامة (stallMessageId - شوف scheduleStallReminder
          // وreply()/sendMessage() بwhatsapp.service.js) - هون منحط علامة
          // "؟!" دائمة على الرسالة الأصلية بدل ما نعيد بعت نصها، ومنوقف
          // بدون أي تذكير تاني (مرة وحدة بس، مش MAX_STALL_REPEATS مرة زي
          // واتساب). لو ما عنا معرّف رسالة (حالات هاندشيك التسجيل المخفية
          // skipHistory:true، ما إلها بابل تتحط عليها علامة أصلاً)، بيضل
          // السلوك القديم (إعادة إرسال النص) كخيار احتياطي.
          if (followUp.waId.endsWith("@webchat") && followUp.stallMessageId) {
            const webChatService = require("./webChat.service");
            await webChatService.markMessageNeedsReminder({
              waId: followUp.waId,
              messageId: followUp.stallMessageId,
            });
            console.log(`followUp.service: ${followUp.waId} - تعليم رسالة شات ويب بعلامة تذكير (بدون إعادة إرسال)`);
          } else {
            const nextRepeatCount = (followUp.stallRepeatCount || 0) + 1;
            if (nextRepeatCount >= MAX_STALL_REPEATS) {
              // 🩹 [إصلاح] وصلنا أقصى عدد تذكيرات وما رد - منوقف بس (بدون
              // تذكير جديد) ومنسيب الجلسة زي ما هي، بدل ما نصفّرها لـidle
              // فوراً. هيك بالنسبة لكل حالات awaiting_* (مش بس الثلاث
              // القدامى: awaiting_meal_name/awaiting_photo/awaiting_visit_end) -
              // لو العميل رجع ورد بعد فترة (حتى لو بعد ساعات، طالما لسا
              // ضمن نافذة الزيارة 12 ساعة أو قبل ما تنطبق حماية الجلسة
              // العالقة SESSION_STALE_MS الـ24 ساعة بـwhatsapp.service.js)،
              // البوت لازم يتفاعل معها طبيعي ويكمّل من نفس الخطوة، مش
              // يتجاهلها أو يفسّرها غلط.
              // ⚠️ قبل هيك كنا بنصفّر awaiting_name/awaiting_phone_confirm/
              // awaiting_rating لـidle هون فوراً (بعد ~15-20 دقيقة بس حسب
              // مدة التذكير)، وهاد كان يكسر بالضبط هالسيناريو: عميل تأخر
              // بالرد بس رجع وردّ قبل ما تخلص الـ12 ساعة - كانت جلسته
              // تنصفّر تلقائياً قبل ما يوصل رده أصلاً. الحماية من الجلسات
              // العالقة للأبد موجودة أصلاً بشكل عام بـSESSION_STALE_MS
              // (24 ساعة من lastMessageAt) بـwhatsapp.service.js، فما في
              // داعي لتصفير إضافي هون.
              console.log(`followUp.service: ${followUp.waId} - وصل أقصى تذكيرات لـ${followUp.stallState} وما رد، واقفين بانتظار جوابه`);
            } else {
              // 🩹 [جديد] منبعت رسالة تذكير قصيرة مستقلة (STALL_REMINDER_TEXT)
              // بدل ما نعيد بعت followUp.stallMessage الكامل من جديد - نفس
              // مبدأ شات الويب (تعليم/تذكير خفيف بدون تكرار النص الطويل).
              await sendMessageFn(followUp.waId, STALL_REMINDER_TEXT, followUp.establishmentId);
              await scheduleStallReminder({
                customerId: followUp.customerId,
                establishmentId: followUp.establishmentId,
                waId: followUp.waId,
                state: followUp.stallState,
                message: followUp.stallMessage,
                repeatCount: nextRepeatCount,
                mealPhotoId: followUp.mealPhotoId,
              });
            }
          }
        }
        await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "sent", sentAt: new Date() } });
        continue;
      }

      if (followUp.type === "meal_photo_request") {
        // 🩹 الحالة صارت تنحط "awaiting_photo" فوراً وقت التسجيل/الزيارة (شوف
        // whatsapp.service.js)، مش لما هاي الرسالة تنبعت متأخر زي قبل - يعني
        // ممكن جداً العميل يكون بعت صورته أصلاً قبل ما توصل هاي المتابعة
        // المجدولة (وانتقلت حالته awaiting_meal_name/idle/الخ). لو هيك،
        // منلغي الرسالة (كانت رح تكون تكرار/طلب صورة بعد ما وصلت أصلاً).
        const session = await WhatsAppSession.findOne({ waId: followUp.waId });
        if (!session || session.state !== "awaiting_photo") {
          await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "cancelled" } });
          continue;
        }
      }

      const buildMessage = MESSAGES[followUp.type];
      if (!buildMessage) throw new Error(`نوع متابعة غير معروف: ${followUp.type}`);

      const [customer, establishment] = await Promise.all([
        Customer.findById(followUp.customerId),
        Establishment.findById(followUp.establishmentId),
      ]);
      const text = buildMessage({
        customerName: customer?.name || "",
        estName: establishment?.name || "",
      });

      const sentId = await sendMessageFn(followUp.waId, text, followUp.establishmentId);

      await WhatsAppSession.findOneAndUpdate(
        { waId: followUp.waId },
        {
          waId: followUp.waId,
          establishmentId: followUp.establishmentId,
          state: STATE_BY_TYPE[followUp.type],
          lastMessageAt: new Date(),
          // بس لطلب صورة الوجبة تحديداً - عشان نميّز "توصلت الرسالة
          // الفعلية هلق" عن الفترة الصامتة قبلها (شوف الشرح بموديل
          // WhatsAppSession/photoRequestSentAt وhandlePhotoResponse)
          ...(followUp.type === "meal_photo_request" ? { photoRequestSentAt: new Date() } : {}),
        },
        { upsert: true }
      );

      // منجدول تذكير "لسا ما جاوبت" لهاد السؤال الجديد يلي لسا بعتناه،
      // نفس ما بنعمل مع أي سؤال awaiting_* تاني
      await scheduleStallReminder({
        customerId: followUp.customerId,
        establishmentId: followUp.establishmentId,
        waId: followUp.waId,
        state: STATE_BY_TYPE[followUp.type],
        message: text,
        webChatMessageId: followUp.waId.endsWith("@webchat") ? sentId : null,
      });

      // منستخدم updateOne المباشر (مش followUp.save()) عشان نتفادى إعادة
      // التحقق من صحة كامل المستند - سجلات قديمة من نظام سابق (قبل ما نبدّل
      // أنواع المتابعة) ممكن يكون فيها قيمة "type" ماعادت مسموحة بالـ enum
      // الحالي، وlave() كانت بترفض الحفظ بصمت وتخليها عالقة للأبد.
      await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "sent", sentAt: new Date() } });
    } catch (err) {
      console.error(
        "\n🔴🔴🔴 followUp.service: فشل إرسال متابعة 🔴🔴🔴\n" +
          `النوع: ${followUp.type} | المعرّف: ${followUp._id.toString()} | waId: ${followUp.waId}\n` +
          `الرسالة: ${err.message}\n${err.stack}\n`
      );

      // 🩹 إعادة محاولة تلقائية: أغلب الفشل هون سببه انقطاع مؤقت باتصال
      // واتساب (Baileys بيرجع يتصل لحاله خلال ثواني)، مش خطأ دائم. قبل هيك
      // كنا نعتبرها "failed" نهائياً من أول محاولة فاشلة وحدة - يعني لو
      // انقطع الاتصال بالثانية يلي كانت مجدولة فيها رسالة (مثلاً طلب صورة
      // الوجبة)، العميل ما كان رح يوصله أي متابعة بعدها إطلاقاً لبقية
      // رحلته. هلق منعيد المحاولة كل 30 ثانية لغاية MAX_SEND_RETRIES مرة
      // قبل ما نستسلم فعلياً ونعلّمها "failed".
      const nextRetryCount = (followUp.retryCount || 0) + 1;
      if (nextRetryCount <= MAX_SEND_RETRIES) {
        await VisitFollowUp.updateOne(
          { _id: followUp._id },
          { $set: { retryCount: nextRetryCount, scheduledAt: new Date(Date.now() + SEND_RETRY_DELAY_MS) } }
        ).catch((e) => console.error("followUp.service: فشل حتى جدولة إعادة المحاولة:", e.message));
      } else {
        await VisitFollowUp.updateOne({ _id: followUp._id }, { $set: { status: "failed" } }).catch((e) =>
          console.error("followUp.service: فشل حتى تحديث حالة الفشل:", e.message)
        );
      }
    }
  }
}

function startFollowUpScheduler() {
  if (intervalHandle) return; // شغّال أصلاً
  intervalHandle = setInterval(() => {
    processDueFollowUps().catch((err) =>
      console.error("followUp.service: خطأ أثناء فحص المتابعات المستحقة:", err.message)
    );
  }, CHECK_INTERVAL_MS);
  console.log(`followUp scheduler: شغّال، بيفحص كل ${CHECK_INTERVAL_MS / 1000} ثانية.`);
}

function stopFollowUpScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

module.exports = {
  configure,
  schedulePhotoRequest,
  scheduleMealNameFallback,
  cancelPendingMealNameFallback,
  scheduleRatingRequest,
  scheduleRatingFinalize,
  scheduleVisitEndCheck,
  scheduleStallReminder,
  cancelPendingStallReminder,
  getVisitWindowMs,
  scheduleVisitAutoClose,
  cancelPendingVisitAutoClose,
  finalizeVisit,
  startFollowUpScheduler,
  stopFollowUpScheduler,
  processDueFollowUps,
  MESSAGES,
};