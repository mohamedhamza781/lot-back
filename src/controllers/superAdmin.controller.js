const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const { CustomerProfile, Establishment, Transaction, BotVisit, MealPhoto } = require("../models");

// GET /api/super-admin/customers
// كل العملاء من كل المنشآت، كل واحد مبيّن تابع لأي مؤسسة، مع فلترة اختيارية
// query params: establishmentId, source, minSpent
const getAllCustomers = asyncHandler(async (req, res) => {
  const { establishmentId, source, minSpent } = req.query;

  const filter = {};
  if (establishmentId) filter.establishmentId = establishmentId;
  if (source) filter.source = source;
  if (minSpent) filter.totalSpent = { $gte: Number(minSpent) };

  const profiles = await CustomerProfile.find(filter)
    .populate("customerId", "name phone email")
    .populate("establishmentId", "name slug city")
    .sort({ totalSpent: -1 });

  return ApiResponse(res, 200, profiles);
});

// GET /api/super-admin/establishments/summary
// نظرة عامة سريعة: كل منشأة وعدد عملائها ومجموع مبيعاتها
const getEstablishmentsSummary = asyncHandler(async (req, res) => {
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const summary = await CustomerProfile.aggregate([
    {
      $group: {
        _id: "$establishmentId",
        customersCount: { $sum: 1 },
        totalRevenue: { $sum: "$totalSpent" },
        totalPointsIssued: { $sum: "$totalPointsEarned" },
        atRiskCount: { $sum: { $cond: [{ $eq: ["$segment", "at_risk"] }, 1, 0] } },
        newThisMonth: { $sum: { $cond: [{ $gte: ["$createdAt", startOfMonth] }, 1, 0] } },
      },
    },
    {
      $lookup: {
        from: "establishments",
        localField: "_id",
        foreignField: "_id",
        as: "establishment",
      },
    },
    { $unwind: "$establishment" },
    {
      $project: {
        _id: 0,
        establishmentId: "$establishment._id",
        name: "$establishment.name",
        slug: "$establishment.slug",
        city: "$establishment.city",
        plan: "$establishment.plan",
        customersCount: 1,
        totalRevenue: 1,
        totalPointsIssued: 1,
        atRiskCount: 1,
        newThisMonth: 1,
      },
    },
    { $sort: { totalRevenue: -1 } },
  ]);

  // نقاط تم استبدالها فعليًا (من سجل العمليات)، منفصلة لأنها مش موجودة بـ CustomerProfile
  const redeemedByEstablishment = await Transaction.aggregate([
    { $match: { type: "redeem" } },
    { $group: { _id: "$establishmentId", totalPointsRedeemed: { $sum: "$pointsSpent" } } },
  ]);
  const redeemedMap = new Map(redeemedByEstablishment.map((r) => [r._id.toString(), r.totalPointsRedeemed]));
  for (const s of summary) {
    s.totalPointsRedeemed = redeemedMap.get(s.establishmentId.toString()) || 0;
  }

  // منشآت ماعندها ولا عميل لسا رح تطلع صفر بدل ما تختفي من التقرير
  const establishments = await Establishment.find().select("name slug city plan");
  const withData = new Set(summary.map((s) => s.establishmentId.toString()));
  for (const est of establishments) {
    if (!withData.has(est._id.toString())) {
      summary.push({
        establishmentId: est._id,
        name: est.name,
        slug: est.slug,
        city: est.city,
        plan: est.plan,
        customersCount: 0,
        totalRevenue: 0,
        totalPointsIssued: 0,
        totalPointsRedeemed: 0,
        atRiskCount: 0,
        newThisMonth: 0,
      });
    }
  }

  return ApiResponse(res, 200, summary);
});

// GET /api/super-admin/platform-analytics
// لوحة تحكم مشغل النظام - تحليلات سلوكية على مستوى المنصة كلها (كل
// المنشآت)، حسب سبيك المرحلة الأولى: عدد العملاء الكلي (أول تسجيل دخول عبر
// QR بس)، زيارات أولى/مكررة لهاد الشهر، معدل النمو، الأقسام الأكثر نشاطاً،
// معدل التفاعل، أفضل/أسوأ أوقات الزيارة، أكثر العملاء نشاطاً، والعملاء
// المهددون بالفقد (مصدرهم خدمة atRisk.service.js اللي بتحسبهم دورياً).
const getPlatformAnalytics = asyncHandler(async (req, res) => {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const botSourceMatch = { source: "whatsapp_bot" };

  const [
    totalCustomers,
    firstVisitsThisMonth,
    firstVisitsLastMonth,
    totalVisitsThisMonth,
    categoryBreakdown,
    engagementAgg,
    hourBreakdown,
    mostActiveProfiles,
    atRiskProfiles,
  ] = await Promise.all([
    // "أول تسجيل دخول عبر QR فقط" = عدد الـ CustomerProfile يلي مصدرها بوت الواتساب
    // (بينحسب مرة وحدة بالضبط لكل عميل بكل منشأة، ما بيتكرر مع زياراته الجاية)
    CustomerProfile.countDocuments(botSourceMatch),
    CustomerProfile.countDocuments({ ...botSourceMatch, createdAt: { $gte: startOfMonth } }),
    CustomerProfile.countDocuments({ ...botSourceMatch, createdAt: { $gte: startOfLastMonth, $lt: startOfMonth } }),
    BotVisit.countDocuments({ startedAt: { $gte: startOfMonth } }),
    MealPhoto.aggregate([
      { $match: { mealCategory: { $ne: null } } },
      { $group: { _id: "$mealCategory", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $project: { _id: 0, category: "$_id", count: 1 } },
    ]),
    CustomerProfile.aggregate([{ $group: { _id: null, totalPoints: { $sum: "$totalPointsEarned" } } }]),
    BotVisit.aggregate([
      { $group: { _id: { $hour: "$startedAt" }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    CustomerProfile.find({ visitsCount: { $gt: 0 } })
      .sort({ visitsCount: -1 })
      .limit(10)
      .populate("customerId", "name phone")
      .populate("establishmentId", "name"),
    CustomerProfile.find({ segment: "at_risk" })
      .sort({ lastVisitAt: 1 })
      .limit(30)
      .populate("customerId", "name phone")
      .populate("establishmentId", "name"),
  ]);

  const repeatVisitsThisMonth = Math.max(0, totalVisitsThisMonth - firstVisitsThisMonth);

  // معدل النمو: مقارنة عدد العملاء الجدد (أول تسجيل عبر QR) هاد الشهر
  // بالشهر يلي قبله
  const growthRate =
    firstVisitsLastMonth > 0
      ? Number((((firstVisitsThisMonth - firstVisitsLastMonth) / firstVisitsLastMonth) * 100).toFixed(1))
      : firstVisitsThisMonth > 0
      ? 100
      : 0;

  const totalBotVisits = await BotVisit.countDocuments();
  const totalPointsIssued = engagementAgg[0]?.totalPoints || 0;
  // معدل التفاعل: متوسط النقاط الممنوحة لكل تفاعل (زيارة) مع البوت
  const engagementRate = totalBotVisits > 0 ? Number((totalPointsIssued / totalBotVisits).toFixed(1)) : 0;

  const bestVisitHour = hourBreakdown[0] || null;
  const worstVisitHour = hourBreakdown.length ? hourBreakdown[hourBreakdown.length - 1] : null;

  const mostActiveCustomers = mostActiveProfiles.map((p) => ({
    customerId: p.customerId?._id,
    name: p.customerId?.name || null,
    phone: p.customerId?.phone || null,
    establishment: p.establishmentId?.name || null,
    visitsCount: p.visitsCount,
    lastVisitAt: p.lastVisitAt,
  }));

  const atRiskCustomers = atRiskProfiles.map((p) => ({
    customerId: p.customerId?._id,
    name: p.customerId?.name || null,
    phone: p.customerId?.phone || null,
    establishment: p.establishmentId?.name || null,
    lastVisitAt: p.lastVisitAt,
    daysSinceLastVisit: p.lastVisitAt ? Math.floor((Date.now() - p.lastVisitAt.getTime()) / (24 * 60 * 60 * 1000)) : null,
  }));

  return ApiResponse(res, 200, {
    totalCustomers,
    visitsThisMonth: { first: firstVisitsThisMonth, repeat: repeatVisitsThisMonth, total: totalVisitsThisMonth },
    growthRate,
    mostActiveCategories: categoryBreakdown,
    engagementRate,
    bestVisitTime: bestVisitHour ? { hour: bestVisitHour._id, count: bestVisitHour.count } : null,
    worstVisitTime: worstVisitHour ? { hour: worstVisitHour._id, count: worstVisitHour.count } : null,
    mostActiveCustomers,
    atRiskCustomers,
  });
});

// GET /api/super-admin/platform-trend?days=14   (سلسلة يومية على مستوى
// المنصة كلها: زيارات + عملاء جدد - تُستخدم بـ chart التحليلات ببداية
// صفحة داشبورد سوبر أدمن، نفس منطق getVisitsTrend بس بدون فلترة establishmentId)
const getPlatformTrend = asyncHandler(async (req, res) => {
  const { days } = req.query;
  const clampedDays = Math.min(Math.max(Number(days) || 14, 7), 90);
  const windowStart = new Date();
  windowStart.setHours(0, 0, 0, 0);
  windowStart.setDate(windowStart.getDate() - (clampedDays - 1));

  const [botVisitsByDay, purchasesByDay, newCustomersByDay] = await Promise.all([
    BotVisit.aggregate([
      { $match: { startedAt: { $gte: windowStart } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$startedAt" } }, count: { $sum: 1 } } },
    ]),
    Transaction.aggregate([
      { $match: { type: "purchase", createdAt: { $gte: windowStart } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    ]),
    CustomerProfile.aggregate([
      { $match: { createdAt: { $gte: windowStart } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    ]),
  ]);

  const botMap = new Map(botVisitsByDay.map((r) => [r._id, r.count]));
  const purchaseMap = new Map(purchasesByDay.map((r) => [r._id, r.count]));
  const newCustomersMap = new Map(newCustomersByDay.map((r) => [r._id, r.count]));

  const trend = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = clampedDays - 1; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    trend.push({
      date: key,
      visits: (botMap.get(key) || 0) + (purchaseMap.get(key) || 0),
      newCustomers: newCustomersMap.get(key) || 0,
    });
  }

  return ApiResponse(res, 200, { days: clampedDays, trend });
});

module.exports = { getAllCustomers, getEstablishmentsSummary, getPlatformAnalytics, getPlatformTrend };