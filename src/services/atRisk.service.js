// خدمة اكتشاف "العملاء المهددون بالفقد" وتنبيه صاحب المطعم تلقائياً - جزء
// من داشبورد مشغل النظام/صاحب المطعم حسب سبيك المرحلة الأولى:
//
//   "العميل الفلاني له أكثر من 12 يوم لم يزور المطعم" -> قاعدة عدم النشاط
//   "العميل الفلاني كان يزورني كل خميس الساعة السادسة وما زار" -> قاعدة كسر النمط
//
// كلا القاعدتين بينشئوا سجل Notification (type: at_risk_alert) مربوط
// بالمنشأة عشان صاحب المطعم يشوفه بالداشبورد ويقرر يتواصل مع العميل مباشرة
// (اتصال/رسالة/واتساب) - النظام بينبه بس، ما بيتواصل تلقائياً مع العميل.

const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const INACTIVITY_DAYS = Number(process.env.AT_RISK_INACTIVITY_DAYS) || 12;
const PATTERN_MIN_VISITS = 3; // أقل عدد زيارات عشان نعتبر إنه في نمط واضح
const PATTERN_MIN_SHARE = 0.5; // نسبة الزيارات يلي لازم تقع بنفس اليوم عشان نعتبره "معتاد"
const PATTERN_GRACE_HOURS = 2; // كم ساعة نستنى بعد وقته المعتاد قبل ما ننبه

const CHECK_INTERVAL_MS = Number(process.env.AT_RISK_CHECK_INTERVAL_MS) || 30 * 60 * 1000; // كل نص ساعة

let intervalHandle = null;

// قاعدة ١: عميل ما زار من أكتر من INACTIVITY_DAYS يوم
async function checkInactiveCustomers() {
  const { CustomerProfile, Notification } = require("../models");

  const threshold = new Date(Date.now() - INACTIVITY_DAYS * 24 * 60 * 60 * 1000);
  const candidates = await CustomerProfile.find({
    lastVisitAt: { $lte: threshold, $ne: null },
    segment: { $ne: "at_risk" }, // ما ننبه مرتين لنفس الحالة
  }).populate("customerId", "name phone");

  for (const profile of candidates) {
    const daysSince = profile.lastVisitAt
      ? Math.floor((Date.now() - profile.lastVisitAt.getTime()) / (24 * 60 * 60 * 1000))
      : null;

    profile.segment = "at_risk";
    await profile.save();

    await Notification.create({
      businessId: profile.establishmentId,
      type: "at_risk_alert",
      title: "عميل مهدد بالفقد",
      body: `${profile.customerId?.name || "عميل"} (${profile.customerId?.phone || ""}) لم يزر منذ ${daysSince} يوم تقريباً - يُنصح بالتواصل معه مباشرة (اتصال/رسالة/واتساب).`,
      meta: {
        customerId: profile.customerId?._id,
        phone: profile.customerId?.phone,
        reason: "inactivity",
        daysSinceLastVisit: daysSince,
      },
    });
  }

  return candidates.length;
}

// قاعدة ٢: عميل عنده نمط زيارة أسبوعي واضح (نفس اليوم غالباً) وفات وقته
// المعتاد اليوم بدون ما يزور
async function checkPatternBreaks() {
  const { CustomerProfile, BotVisit, Notification } = require("../models");

  const profiles = await CustomerProfile.find({ visitsCount: { $gte: PATTERN_MIN_VISITS } }).populate(
    "customerId",
    "name phone"
  );

  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  let alertsCreated = 0;

  for (const profile of profiles) {
    const visits = await BotVisit.find({
      customerId: profile.customerId,
      establishmentId: profile.establishmentId,
    })
      .sort({ startedAt: -1 })
      .limit(20);

    if (visits.length < PATTERN_MIN_VISITS) continue;

    const dayCounts = {};
    const hourCounts = {};
    for (const v of visits) {
      const d = new Date(v.startedAt);
      dayCounts[d.getDay()] = (dayCounts[d.getDay()] || 0) + 1;
      hourCounts[d.getHours()] = (hourCounts[d.getHours()] || 0) + 1;
    }

    const [modeDayStr, modeDayCount] = Object.entries(dayCounts).sort((a, b) => b[1] - a[1])[0];
    if (modeDayCount / visits.length < PATTERN_MIN_SHARE) continue; // ما في نمط واضح كفاية

    const modeDay = Number(modeDayStr);
    if (now.getDay() !== modeDay) continue; // اليوم مش يومه المعتاد

    const [modeHourStr] = Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0];
    const expectedHour = Number(modeHourStr);

    const graceDeadline = new Date(now);
    graceDeadline.setHours(expectedHour + PATTERN_GRACE_HOURS, 0, 0, 0);
    if (now < graceDeadline) continue; // لسا بدري، ممكن يزور

    const visitedToday = visits.some((v) => v.startedAt >= todayStart);
    if (visitedToday) continue; // زار أصلاً، كله تمام

    const alreadyAlertedToday = await Notification.findOne({
      businessId: profile.establishmentId,
      type: "at_risk_alert",
      "meta.customerId": profile.customerId,
      "meta.reason": "pattern_break",
      createdAt: { $gte: todayStart },
    });
    if (alreadyAlertedToday) continue;

    await Notification.create({
      businessId: profile.establishmentId,
      type: "at_risk_alert",
      title: "زيارة معتادة لم تحصل اليوم",
      body: `${profile.customerId?.name || "عميل"} (${profile.customerId?.phone || ""}) عادة يزور يوم ${DAY_NAMES[modeDay]} حوالي الساعة ${expectedHour}:00، واليوم لسا ما زار - يُنصح بالتواصل معه الآن.`,
      meta: {
        customerId: profile.customerId?._id,
        phone: profile.customerId?.phone,
        reason: "pattern_break",
        usualDay: DAY_NAMES[modeDay],
        usualHour: expectedHour,
      },
    });
    alertsCreated += 1;
  }

  return alertsCreated;
}

async function runAtRiskChecks() {
  const inactiveCount = await checkInactiveCustomers();
  const patternCount = await checkPatternBreaks();
  if (inactiveCount || patternCount) {
    console.log(`atRisk.service: تنبيهات جديدة - عدم نشاط: ${inactiveCount}، كسر نمط: ${patternCount}`);
  }
}

function startAtRiskScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    runAtRiskChecks().catch((err) => console.error("atRisk.service: خطأ أثناء فحص العملاء المهددين:", err.message));
  }, CHECK_INTERVAL_MS);
  console.log(`atRisk scheduler: شغّال، بيفحص كل ${Math.round(CHECK_INTERVAL_MS / 60000)} دقيقة.`);
  // فحص أول فوري عند تشغيل السيرفر، بدون ما نستنى أول دورة
  runAtRiskChecks().catch((err) => console.error("atRisk.service: خطأ بالفحص الأولي:", err.message));
}

function stopAtRiskScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

module.exports = {
  checkInactiveCustomers,
  checkPatternBreaks,
  runAtRiskChecks,
  startAtRiskScheduler,
  stopAtRiskScheduler,
};