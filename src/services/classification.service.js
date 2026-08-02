// خدمة تصنيف العملاء على مرحلتين:
//
//   المرحلة ١ - تصنيف النشاط (activityTier): مبني على عدد الزيارات خلال
//   آخر 30 يوم (نافذة متحركة، مش شهر تقويمي ثابت) - بيعكس مستوى تفاعل
//   العميل مؤخراً.
//
//   المرحلة ٢ - حالة العميل (recencyStatus): مبنية على عدد الأيام منذ آخر
//   زيارة فعلية - بتجاوب عن سؤال "هل العميل نشط فعلياً هلق؟" بغض النظر عن
//   تصنيف نشاطه القديم.
//
// ليش فصلناهم عن بعض: عميل زار 12 مرة الشهر الماضي (activityTier=ambassador)
// بس آخر زيارة إله من 35 يوم -> recencyStatus=lost. هو مش سفير فعلياً
// حالياً، هو عميل مفقود - رقم النشاط التاريخي لحاله ما بيكفي.
//
// مصدر عدّ الزيارات: نجمع BotVisit (تواصل عبر بوت الواتساب) و Transaction
// من نوع purchase (تسجيل شراء يدوي بالداشبورد) سوا، لأنه هيك المصدرين
// الفعليين المتوفرين حالياً لتسجيل "زيارة" بالنظام.

const ACTIVITY_WINDOW_DAYS = Number(process.env.ACTIVITY_WINDOW_DAYS) || 30;
const AT_RISK_DAYS = Number(process.env.RECENCY_AT_RISK_DAYS) || 14;
const LOST_DAYS = Number(process.env.RECENCY_LOST_DAYS) || 30;
const CHECK_INTERVAL_MS = Number(process.env.CLASSIFICATION_CHECK_INTERVAL_MS) || 60 * 60 * 1000; // كل ساعة

// عتبات المرحلة ١ (من الأعلى للأدنى) - أول تطابق (visitsInWindow >= min) بيفوز
const ACTIVITY_TIERS = [
  { id: "ambassador", emoji: "🟠", label: "سفير", min: 13 },
  { id: "loyal", emoji: "🟣", label: "عميل وفيّ", min: 9 },
  { id: "active", emoji: "🟡", label: "عميل نشط", min: 5 },
  { id: "hesitant", emoji: "🔵", label: "عميل متردد", min: 0 }, // نهاية السلسلة: 0-4 زيارات، أو عميل قديم ساكت
];

const RECENCY_LABELS = {
  normal: { emoji: "🟢", label: "طبيعي" },
  at_risk: { emoji: "🔴", label: "معرّض للفقد" },
  lost: { emoji: "⚫", label: "مفقود" },
};

const ACTIVITY_LABELS = {
  new: { emoji: "🟢", label: "زائر جديد" },
  ...Object.fromEntries(ACTIVITY_TIERS.map((t) => [t.id, { emoji: t.emoji, label: t.label }])),
};

// المرحلة ١: عدد الزيارات بالنافذة + هل هاي أول زيارة إله بحياته
function computeActivityTier({ visitsInWindow, totalVisitsEver }) {
  if ((totalVisitsEver || 0) <= 1) return "new"; // 🟢 زائر جديد - أول زيارة إله أبداً بهاي المنشأة
  const tier = ACTIVITY_TIERS.find((t) => visitsInWindow >= t.min);
  return tier ? tier.id : "hesitant";
}

// المرحلة ٢: عدد الأيام منذ آخر زيارة فعلية
function computeRecencyStatus(daysSinceLastVisit) {
  if (daysSinceLastVisit === null || daysSinceLastVisit === undefined) return "normal"; // ما في تاريخ زيارة مسجل أصلاً
  if (daysSinceLastVisit >= LOST_DAYS) return "lost";
  if (daysSinceLastVisit >= AT_RISK_DAYS) return "at_risk";
  return "normal";
}

// بيرجع الوصف "الفعلي" لحالة العميل حالياً - recencyStatus عندها أولوية،
// لأنها الحقيقة الحالية (شوف مثال "السفير المفقود" فوق بأعلى الملف)
function getEffectiveStatusLabel(profile) {
  if (profile.recencyStatus && profile.recencyStatus !== "normal") {
    return RECENCY_LABELS[profile.recencyStatus];
  }
  return ACTIVITY_LABELS[profile.activityTier] || ACTIVITY_LABELS.new;
}

async function countVisitsInWindow(customerId, establishmentId, windowStart) {
  const { BotVisit, Transaction } = require("../models");
  const [botVisits, purchases] = await Promise.all([
    BotVisit.countDocuments({ customerId, establishmentId, startedAt: { $gte: windowStart } }),
    Transaction.countDocuments({
      customerId,
      establishmentId,
      type: "purchase",
      createdAt: { $gte: windowStart },
    }),
  ]);
  return botVisits + purchases;
}

// بيعيد حساب وحفظ تصنيف عميل واحد - يُستدعى فوراً بعد أي زيارة/شراء جديد
// (شوف whatsapp.service.js و transaction.controller.js) عشان الداشبورد
// يعكس الحالة الفعلية مباشرة، بدون ما ننتظر دورة الجدولة القادمة.
async function classifyProfile(profile) {
  const windowStart = new Date(Date.now() - ACTIVITY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const visitsInWindow = await countVisitsInWindow(profile.customerId, profile.establishmentId, windowStart);

  const lastVisit = profile.lastVisitAt || profile.lastPurchaseAt || null;
  const daysSinceLastVisit = lastVisit
    ? Math.floor((Date.now() - lastVisit.getTime()) / (24 * 60 * 60 * 1000))
    : null;

  profile.activityTier = computeActivityTier({ visitsInWindow, totalVisitsEver: profile.visitsCount });
  profile.recencyStatus = computeRecencyStatus(daysSinceLastVisit);
  profile.lastClassifiedAt = new Date();
  await profile.save();

  return {
    activityTier: profile.activityTier,
    recencyStatus: profile.recencyStatus,
    visitsInWindow,
    daysSinceLastVisit,
  };
}

// الجدولة الدورية: بتمر على كل بروفايلات العملاء وبتعيد التصنيف - ضرورية
// لأنه recencyStatus (وحتى activityTier أحياناً) بيتغيّر بمرور الوقت لحاله
// حتى لو العميل ما زار (يعني ما في event جديد يشغّل classifyProfile).
// بترسل تنبيه بس أول مرة يتحول فيها العميل لـ "معرض للفقد" أو "مفقود".
// بيدوّر على سبب محتمل من آراء/شكاوى العميل السابقة عن طريق البوت (Feedback)
// - بيفضّل أحدث تقييم سلبي (١-٢ من ٥) إذا موجود، وإلا بيرجع آخر رأي كتبه
// العميل حتى لو ما كان فيه رقم تقييم واضح (نص حر بس).
async function findLikelyComplaintReason(customerId, establishmentId) {
  const { Feedback } = require("../models");
  const recentFeedback = await Feedback.find({ customerId, establishmentId }).sort({ createdAt: -1 }).limit(10);
  if (recentFeedback.length === 0) return null;

  const negative = recentFeedback.find((f) => f.ratingValue !== null && f.ratingValue <= 2);
  const chosen = negative || recentFeedback[0];
  return { message: chosen.message, ratingValue: chosen.ratingValue, createdAt: chosen.createdAt };
}

async function runClassification() {
  const { CustomerProfile, Notification } = require("../models");
  const profiles = await CustomerProfile.find({}).populate("customerId", "name phone");

  let changed = 0;
  for (const profile of profiles) {
    const previousRecency = profile.recencyStatus;
    const result = await classifyProfile(profile);

    const becameWorse =
      result.recencyStatus !== previousRecency && (result.recencyStatus === "at_risk" || result.recencyStatus === "lost");

    if (becameWorse) {
      changed += 1;
      const { label } = RECENCY_LABELS[result.recencyStatus];
      const complaint = await findLikelyComplaintReason(profile.customerId?._id, profile.establishmentId);
      const reasonText = complaint
        ? ` رأيه السابق عن طريق البوت: "${complaint.message}"${complaint.ratingValue ? ` (تقييم ${complaint.ratingValue}/٥)` : ""}.`
        : "";

      await Notification.create({
        businessId: profile.establishmentId,
        type: "at_risk_alert",
        title: `عميل ${label}`,
        body: `${profile.customerId?.name || "عميل"} (${profile.customerId?.phone || ""}) أصبح "${label}" - آخر زيارة منذ ${result.daysSinceLastVisit ?? "؟"} يوم تقريباً (تصنيف نشاطه: ${ACTIVITY_LABELS[result.activityTier]?.label}).${reasonText}`,
        meta: {
          customerId: profile.customerId?._id,
          phone: profile.customerId?.phone,
          reason: "recency_status_change",
          recencyStatus: result.recencyStatus,
          activityTier: result.activityTier,
          daysSinceLastVisit: result.daysSinceLastVisit,
          lastFeedback: complaint,
        },
      });
    }
  }

  if (changed) {
    console.log(`classification.service: ${changed} عميل تغيّرت حالته (معرّض للفقد/مفقود)`);
  }

  return { totalProfiles: profiles.length, changed };
}

let intervalHandle = null;

function startClassificationScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    runClassification().catch((err) => console.error("classification.service: خطأ أثناء إعادة التصنيف الدوري:", err.message));
  }, CHECK_INTERVAL_MS);
  console.log(`classification scheduler: شغّال، بيعيد التصنيف كل ${Math.round(CHECK_INTERVAL_MS / 60000)} دقيقة.`);
  // تصنيف أول فوري عند تشغيل السيرفر، بدون ما نستنى أول دورة
  runClassification().catch((err) => console.error("classification.service: خطأ بالتصنيف الأولي:", err.message));
}

function stopClassificationScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

module.exports = {
  ACTIVITY_TIERS,
  ACTIVITY_LABELS,
  RECENCY_LABELS,
  computeActivityTier,
  computeRecencyStatus,
  getEffectiveStatusLabel,
  classifyProfile,
  runClassification,
  startClassificationScheduler,
  stopClassificationScheduler,
};