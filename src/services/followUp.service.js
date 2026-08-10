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

// بتتنادى كل مرة نسأل فيها العميل سؤال وننتظر رده (أي حالة awaiting_*) -
// بتجدول تذكير لطيف لو ضل واقف بدون رد لمدة STALL_REMINDER_DELAY_MS.
// "state" هون هو حالة الجلسة (awaiting_name، awaيting_photo...) عشان نعرف
// وقت التنفيذ شو بالضبط لازم نذكّره فيه.
// "repeatCount" بيعد كم مرة تكرر هاد التذكير لحد هلق - عشان نوقف نهائياً
// بعد MAX_STALL_REPEATS مرة ولا نضل نزعج نفس الرقم للأبد لو ما رد خالص
// (نفس نمط السلوك يلي واتساب بيشوفه سبام/إزعاج ويقيّد الحساب على أساسه)
async function scheduleStallReminder({ customerId, establishmentId, waId, state, message, repeatCount = 0, mealPhotoId = null }) {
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
    // مستخدمة بس لما stallState يكون "awaiting_meal_name" - عشان لو العميل
    // ما رد بعد كل التذكيرات، نقدر نكمل بتخمين الذكاء الاصطناعي (شوف
    // processMealNameAiFallback تحت) بدل ما نصفّر الجلسة بالكامل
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
  meal_name_request: ({ customerName }) =>
    `${customerName} 🌿✨ \n` +
    `على الأكيد قمتم بـ اختيار *الوجبة*\n\n` +
    `لزيادة عدد نقاطكم في \n` +
    `المجتمع شاركنــــــا 👇🏻\n\n` +
    `• إسم الوجبة  🌮\n\n\n` +
    `في انتظار ردك لا تنسى \n` +
    `رد مميزة يعني نقاط *أعلى وأكثر*`,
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

const STATE_BY_TYPE = {
  meal_photo_request: "awaiting_photo",
  rating_request: "awaiting_rating",
  visit_end_check: "awaiting_visit_end",
};

// معالجة خاصة لنوع "meal_name_ai_fallback" - مش رسالة نصية ثابتة زي الباقي،
// لازم يحلل الصورة فعلياً بالذكاء الاصطناعي، يحفظ النتيجة، وبعدين يكمل
// الرحلة (طلب التقييم) وكأنه العميل جاوب
async function processMealNameAiFallback({ mealPhotoId, customerId, establishmentId, waId }) {
  const { MealPhoto, WhatsAppSession } = require("../models");
  const aiService = require("./ai.service");
  const fs = require("fs");
  const path = require("path");

  const mealPhoto = mealPhotoId ? await MealPhoto.findById(mealPhotoId) : null;

  // لو العميل كان جاوب أصلاً (السباق بين رده والمهلة)، منتجاهل هاد التخمين
  if (!mealPhoto || mealPhoto.mealName) {
    return;
  }

  try {
    const filename = path.basename(mealPhoto.imageUrl);
    const filePath = path.join(__dirname, "..", "..", "uploads", "meal-photos", filename);
    const buffer = fs.readFileSync(filePath);
    const ext = path.extname(filename).replace(".", "") || "jpeg";
    const mimetype = `image/${ext === "jpg" ? "jpeg" : ext}`;

    const guess = await aiService.guessMealFromImage(buffer.toString("base64"), mimetype);

    mealPhoto.mealName = guess?.name || "غير محدد";
    mealPhoto.mealCategory = guess?.category || "أخرى";
    mealPhoto.mealNameSource = "ai";
    await mealPhoto.save();

    // نبعت اسم الأكلة كرسالة منفصلة مباشرة بعد تحليل الذكاء الاصطناعي
    if (mealPhoto.mealName && mealPhoto.mealName !== "غير محدد" && sendMessageFn) {
      try {
        await sendMessageFn(waId, mealPhoto.mealName, establishmentId);
      } catch (nameErr) {
        console.error("followUp.service: فشل إرسال اسم الأكلة:", nameErr.message);
      }
    }
  } catch (err) {
    console.error("followUp.service: فشل تخمين اسم الأكلة بالذكاء الاصطناعي:", err.message);
    mealPhoto.mealName = mealPhoto.mealName || "غير محدد";
    mealPhoto.mealNameSource = mealPhoto.mealNameSource || "ai";
    await mealPhoto.save();
  }

  // منكمل الرحلة تلقائياً (زي لو العميل جاوب) - نجدول طلب التقييم
  await scheduleRatingRequest({ customerId, establishmentId, waId });

  await WhatsAppSession.findOneAndUpdate(
    { waId },
    { waId, establishmentId, state: "idle", lastMessageAt: new Date() },
    { upsert: true }
  );
}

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
        await processMealNameAiFallback({
          mealPhotoId: followUp.mealPhotoId,
          customerId: followUp.customerId,
          establishmentId: followUp.establishmentId,
          waId: followUp.waId,
        });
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
          const nextRepeatCount = (followUp.stallRepeatCount || 0) + 1;
          if (nextRepeatCount >= MAX_STALL_REPEATS) {
            if (followUp.stallState === "awaiting_meal_name" && followUp.mealPhotoId) {
              // ما رد باسم الأكلة رغم كل التذكيرات - منكمل الرحلة تلقائياً
              // بتخمين الذكاء الاصطناعي (زي لو جاوب) بدل ما نصفّر الجلسة
              // بالكامل، عشان ما نقطع رحلته (التقييم لسا جاي بعدها)
              await processMealNameAiFallback({
                mealPhotoId: followUp.mealPhotoId,
                customerId: followUp.customerId,
                establishmentId: followUp.establishmentId,
                waId: followUp.waId,
              });
            } else {
              // 🩹 وصلنا أقصى عدد تذكيرات وما رد - منستسلم من التذكير (زي
              // قبل)، بس كمان لازم نصفّر حالة الجلسة لـ idle. لو ما صفّرناها،
              // أي رسالة جديدة توصل من هاد الرقم بعد هيك (حتى لو مسح QR من
              // الأول بعد أيام) بتضل تتفسر غلط على أساس هاي الحالة القديمة
              // (مثلاً يترد عليه "ابعت رقمك" بدل ما ترحب فيه من جديد ويسأله
              // اسمه) - وهاد بالظبط السبب يلي كان عم يعلّق الجلسات للأبد.
              session.state = "idle";
              session.establishmentId = null;
              session.pendingName = null;
              session.pendingReferralCode = null;
              await session.save();
            }
          } else {
            await sendMessageFn(followUp.waId, followUp.stallMessage, followUp.establishmentId);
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

      await sendMessageFn(followUp.waId, text, followUp.establishmentId);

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
  scheduleVisitEndCheck,
  scheduleStallReminder,
  cancelPendingStallReminder,
  startFollowUpScheduler,
  stopFollowUpScheduler,
  processDueFollowUps,
  MESSAGES,
};