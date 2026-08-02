const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const { BotVisit, MealPhoto, OrderEntry, Feedback, Customer, CustomerProfile, Transaction, Message } = require("../models");

// $dayOfWeek بمونجو: 1=الأحد ... 7=السبت
const DAY_NAMES = ["", "الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

// GET /api/analytics/overview   (تحليلات عامة على مستوى المنشأة كاملة)
const getOverview = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const match = { establishmentId };

  // 1) أنماط الزيارات (أيام/ساعات الذروة والركود) - من BotVisit.startedAt
  const visitPatterns = await BotVisit.aggregate([
    { $match: match },
    {
      $group: {
        _id: { day: { $dayOfWeek: "$startedAt" }, hour: { $hour: "$startedAt" } },
        count: { $sum: 1 },
      },
    },
  ]);

  const byDay = {};
  const byHour = {};
  for (const row of visitPatterns) {
    const dayName = DAY_NAMES[row._id.day] || "غير معروف";
    byDay[dayName] = (byDay[dayName] || 0) + row.count;
    byHour[row._id.hour] = (byHour[row._id.hour] || 0) + row.count;
  }
  const visitsByDay = Object.entries(byDay)
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => b.count - a.count);
  const visitsByHour = Object.entries(byHour)
    .map(([hour, count]) => ({ hour: Number(hour), count }))
    .sort((a, b) => a.hour - b.hour);

  // 2) أكثر الوجبات طلباً + عدد العملاء المهتمين بكل وحدة
  const mealPopularity = await MealPhoto.aggregate([
    { $match: { ...match, mealName: { $ne: null } } },
    {
      $group: {
        _id: { $toLower: "$mealName" },
        displayName: { $first: "$mealName" },
        count: { $sum: 1 },
        customerIds: { $addToSet: "$customerId" },
        category: { $first: "$mealCategory" },
      },
    },
    { $sort: { count: -1 } },
    { $limit: 15 },
    {
      $project: {
        _id: 0,
        mealName: "$displayName",
        category: 1,
        timesOrdered: "$count",
        interestedCustomers: { $size: "$customerIds" },
      },
    },
  ]);

  // 3) توزيع تصنيف الوجبات (شرقي/غربي/أخرى) على مستوى المنشأة كاملة
  const categoryBreakdown = await MealPhoto.aggregate([
    { $match: { ...match, mealCategory: { $ne: null } } },
    { $group: { _id: "$mealCategory", count: { $sum: 1 } } },
    { $project: { _id: 0, category: "$_id", count: 1 } },
  ]);

  // 4) أيام/ساعات البيع القوية والضعيفة (من سجل الطلبات اليدوي)
  const orderPatterns = await OrderEntry.aggregate([
    { $match: match },
    {
      $group: {
        _id: { day: { $dayOfWeek: "$orderedAt" }, hour: { $hour: "$orderedAt" } },
        totalAmount: { $sum: "$amount" },
        count: { $sum: 1 },
      },
    },
  ]);

  const salesByDay = {};
  const salesByHour = {};
  for (const row of orderPatterns) {
    const dayName = DAY_NAMES[row._id.day] || "غير معروف";
    if (!salesByDay[dayName]) salesByDay[dayName] = { count: 0, totalAmount: 0 };
    salesByDay[dayName].count += row.count;
    salesByDay[dayName].totalAmount += row.totalAmount;

    if (!salesByHour[row._id.hour]) salesByHour[row._id.hour] = { count: 0, totalAmount: 0 };
    salesByHour[row._id.hour].count += row.count;
    salesByHour[row._id.hour].totalAmount += row.totalAmount;
  }
  const salesByDayArr = Object.entries(salesByDay)
    .map(([day, v]) => ({ day, ...v }))
    .sort((a, b) => b.totalAmount - a.totalAmount);
  const salesByHourArr = Object.entries(salesByHour)
    .map(([hour, v]) => ({ hour: Number(hour), ...v }))
    .sort((a, b) => a.hour - b.hour);

  return ApiResponse(res, 200, {
    visitsByDay,
    visitsByHour,
    mealPopularity,
    categoryBreakdown,
    salesByDay: salesByDayArr,
    salesByHour: salesByHourArr,
  });
});

// GET /api/analytics/customers/:id   (تحليل سلوك عميل معين بالتفصيل)
const getCustomerBehavior = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const customerId = req.params.id;
  const match = { establishmentId, customerId };

  const [visits, meals, orders, feedbackList, customer, profile, inboundMessagesCount, lastInboundMessage] = await Promise.all([
    BotVisit.find(match).sort({ startedAt: -1 }),
    MealPhoto.find(match).sort({ createdAt: -1 }),
    OrderEntry.find(match).sort({ orderedAt: -1 }),
    Feedback.find(match).sort({ createdAt: -1 }),
    Customer.findById(customerId),
    CustomerProfile.findOne(match),
    // عدد الرسائل الواردة الفعلية من العميل عبر واتساب (تفاعله المباشر مع
    // البوت - رسائل كتبها هو، مش الرسائل الصادرة إله من النظام)
    Message.countDocuments({ businessId: establishmentId, customerId, direction: "inbound" }),
    Message.findOne({ businessId: establishmentId, customerId, direction: "inbound" }).sort({ createdAt: -1 }),
  ]);

  // توزيع الزيارات حسب اليوم والساعة
  const dayCounts = {};
  const hourCounts = {};
  for (const v of visits) {
    const d = new Date(v.startedAt);
    const dayName = DAY_NAMES[d.getDay() + 1] || "غير معروف"; // getDay(): 0=Sunday، نفس ترقيم $dayOfWeek بعد +1
    dayCounts[dayName] = (dayCounts[dayName] || 0) + 1;
    hourCounts[d.getHours()] = (hourCounts[d.getHours()] || 0) + 1;
  }
  const favoriteDay = Object.entries(dayCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const favoriteHour = Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  // متوسط عدد الزيارات أسبوعياً (من أول زيارة لحد هلق)
  let weeklyVisitRate = 0;
  if (visits.length > 1) {
    const oldest = visits[visits.length - 1].startedAt;
    const weeksElapsed = Math.max(1, (Date.now() - new Date(oldest).getTime()) / (7 * 24 * 60 * 60 * 1000));
    weeklyVisitRate = Number((visits.length / weeksElapsed).toFixed(1));
  }

  // تفضيل الأكل (تصنيف شرقي/غربي/أخرى) + أكثر الأكلات تكراراً لهاد العميل
  const categoryCounts = {};
  const mealCounts = {};
  for (const m of meals) {
    if (m.mealCategory) categoryCounts[m.mealCategory] = (categoryCounts[m.mealCategory] || 0) + 1;
    if (m.mealName) mealCounts[m.mealName] = (mealCounts[m.mealName] || 0) + 1;
  }
  const favoriteCategory = Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const topMeals = Object.entries(mealCounts)
    .map(([mealName, count]) => ({ mealName, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const totalSpent = orders.reduce((sum, o) => sum + o.amount, 0);
  const avgOrderValue = orders.length ? Math.round(totalSpent / orders.length) : 0;

  const lastVisitAt = profile?.lastVisitAt || profile?.lastPurchaseAt || null;
  // أول زيارة إله بحياته بهاي المنشأة - visits مرتبة تنازلياً (الأحدث أول)،
  // فآخر عنصر بالمصفوفة هو الأقدم
  const firstVisitAt = visits.length > 0 ? visits[visits.length - 1].startedAt : null;

  // === ملخص تفاعله مع النظام (Engagement) ===
  // بنجمع كل قنوات التفاعل الفعلية يلي سجلها العميل بنفسه عبر البوت:
  // زياراته + صور الوجبات يلي بعتها + آراؤه/تقييماته + رسائله الواردة مباشرة
  const totalInteractions = visits.length + meals.length + feedbackList.length + inboundMessagesCount;
  const lastInteractionCandidates = [
    visits[0]?.startedAt,
    meals[0]?.createdAt,
    feedbackList[0]?.createdAt,
    lastInboundMessage?.createdAt,
  ].filter(Boolean);
  const lastInteractionAt =
    lastInteractionCandidates.length > 0
      ? new Date(Math.max(...lastInteractionCandidates.map((d) => new Date(d).getTime())))
      : null;

  const engagementSummary = {
    totalVisits: visits.length,
    mealPhotosSent: meals.length,
    feedbackGiven: feedbackList.length,
    inboundMessages: inboundMessagesCount,
    totalInteractions,
    lastInteractionAt,
  };

  // تجميع شهري - مفتاح "YYYY-MM"، مرتب زمنياً من الأقدم للأحدث
  function monthKey(date) {
    const d = new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  // زياراته شهرياً + تقييم الاتجاه (طالع/نازل/مستقر) - بيقارن آخر شهرين
  // فيهم بيانات فعلية (مش بالضرورة الشهر التقويمي الحالي لو ما زار فيه أصلاً)
  const visitsByMonth = new Map();
  for (const v of visits) {
    const key = monthKey(v.startedAt);
    visitsByMonth.set(key, (visitsByMonth.get(key) || 0) + 1);
  }
  const monthlyVisits = [...visitsByMonth.entries()]
    .sort((a, b) => (a[0] > b[0] ? 1 : -1))
    .map(([month, count]) => ({ month, count }));

  let visitTrend = null;
  if (monthlyVisits.length >= 2) {
    const current = monthlyVisits[monthlyVisits.length - 1];
    const previous = monthlyVisits[monthlyVisits.length - 2];
    const changePercent = previous.count > 0 ? Math.round(((current.count - previous.count) / previous.count) * 100) : null;
    const direction = current.count > previous.count ? "up" : current.count < previous.count ? "down" : "flat";
    visitTrend = {
      currentMonth: current.month,
      currentCount: current.count,
      previousMonth: previous.month,
      previousCount: previous.count,
      changePercent,
      direction,
    };
  } else if (monthlyVisits.length === 1) {
    visitTrend = {
      currentMonth: monthlyVisits[0].month,
      currentCount: monthlyVisits[0].count,
      previousMonth: null,
      previousCount: 0,
      changePercent: null,
      direction: "flat",
    };
  }

  // آراؤه شهرياً (متوسط تقييم + عدد الآراء + الآراء نفسها) - بدل ما نعرض
  // بس آخر رأي، منقدر نعرض تطوّر رضاه شهر عن شهر
  const feedbackByMonth = new Map();
  for (const f of feedbackList) {
    const key = monthKey(f.createdAt);
    if (!feedbackByMonth.has(key)) feedbackByMonth.set(key, { sum: 0, ratedCount: 0, entries: [] });
    const entry = feedbackByMonth.get(key);
    if (f.ratingValue !== null && f.ratingValue !== undefined) {
      entry.sum += f.ratingValue;
      entry.ratedCount += 1;
    }
    entry.entries.push({ message: f.message, ratingValue: f.ratingValue, createdAt: f.createdAt });
  }
  const monthlyFeedback = [...feedbackByMonth.entries()]
    .sort((a, b) => (a[0] > b[0] ? -1 : 1)) // الأحدث أول - أهم شي يشوفه صاحب المطعم
    .map(([month, v]) => ({
      month,
      count: v.entries.length,
      avgRating: v.ratedCount > 0 ? Number((v.sum / v.ratedCount).toFixed(2)) : null,
      entries: v.entries,
    }));

  return ApiResponse(res, 200, {
    customer: customer ? { id: customer._id, name: customer.name, phone: customer.phone } : null,
    profile: profile
      ? {
          pointsBalance: profile.pointsBalance,
          visitsCount: profile.visitsCount,
          segment: profile.segment,
          activityTier: profile.activityTier,
          recencyStatus: profile.recencyStatus,
          lastVisitAt,
        }
      : null,
    engagementSummary,
    visitStats: {
      totalVisits: visits.length,
      firstVisitAt,
      lastVisitAt,
      favoriteDay,
      favoriteHour: favoriteHour !== null ? Number(favoriteHour) : null,
      weeklyVisitRate,
      byDay: Object.entries(dayCounts).map(([day, count]) => ({ day, count })),
      byHour: Object.entries(hourCounts)
        .map(([hour, count]) => ({ hour: Number(hour), count }))
        .sort((a, b) => a.hour - b.hour),
      // سجل الزيارات كامل (تاريخ + وقت دقيق لكل زيارة، الأحدث أول) - مش
      // محدود بعدد معيّن، عشان "سجل زياراته كلها" يلي طلبه صاحب المطعم
      allVisits: visits.map((v) => v.startedAt),
      monthlyVisits,
      visitTrend,
    },
    mealPreferences: {
      favoriteCategory,
      categoryCounts,
      topMeals,
    },
    orderStats: {
      totalOrders: orders.length,
      totalSpent,
      avgOrderValue,
      recentOrders: orders.slice(0, 10),
    },
    recentFeedback: feedbackList.slice(0, 10),
    feedbackByMonth: monthlyFeedback,
  });
});

// بيرجع تسمية عربية لساعة (٠-٢٣) بصيغة "الساعة ٣ م"
function hourLabel(h) {
  const period = h < 12 ? "ص" : "م";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `الساعة ${h12} ${period}`;
}

// بيحسب توزيع الزيارات على مدار اليوم (٢٤ ساعة) لمنشأة معيّنة، بدءاً من
// تاريخ معيّن (sinceDate) - وبيرجع القائمة كاملة مرتبة تنازلياً + أفضل
// وأسوأ ساعة (الأسوأ = أقل ساعة فيها زيارات فعلية، مش ساعة بدون زيارات
// أصلاً زي ساعات الإغلاق - وإلا كل ساعات الإغلاق بتتعادل كـ"أسوأ وقت"
// وهاد مش مفيد لصاحب المطعم).
async function bestWorstHoursFor(establishmentId, sinceDate) {
  const rows = await BotVisit.aggregate([
    { $match: { establishmentId, startedAt: { $gte: sinceDate } } },
    { $group: { _id: { $hour: "$startedAt" }, count: { $sum: 1 } } },
  ]);

  if (rows.length === 0) return { hours: [], best: null, worst: null };

  const hours = rows
    .map((r) => ({ hour: r._id, label: hourLabel(r._id), count: r.count }))
    .sort((a, b) => b.count - a.count);

  return { hours, best: hours[0], worst: hours[hours.length - 1] };
}

// GET /api/analytics/dashboard-kpis   (مؤشرات لوحة تحكم صاحب المطعم المبنية
// على الزيارات الفعلية - عملاء جدد/عائدون، إجمالي زيارات، متوسط الزيارات،
// أكثر العملاء نشاطاً - حسب سبيك المرحلة الأولى من الـ MVP)
const getDashboardKpis = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const match = { establishmentId };

  const now = new Date();
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - now.getDay()); // الأحد بداية الأسبوع
  startOfWeek.setHours(0, 0, 0, 0);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const EIGHT_WEEKS_MS = 8 * 7 * 24 * 60 * 60 * 1000;
  const eightWeeksAgo = new Date(now.getTime() - EIGHT_WEEKS_MS);

  const [
    newThisWeek,
    newThisMonth,
    returningCustomersCount,
    totalCustomersCount,
    visitsThisWeek,
    visitsThisMonth,
    eligibleForAvg,
    mostActiveProfiles,
    hourCounts,
    visitTimesDay,
    visitTimesWeek,
    visitTimesMonth,
    redeemedAgg,
  ] = await Promise.all([
    CustomerProfile.countDocuments({ ...match, createdAt: { $gte: startOfWeek } }),
    CustomerProfile.countDocuments({ ...match, createdAt: { $gte: startOfMonth } }),
    CustomerProfile.countDocuments({ ...match, visitsCount: { $gt: 1 } }),
    CustomerProfile.countDocuments(match),
    BotVisit.countDocuments({ ...match, startedAt: { $gte: startOfWeek } }),
    BotVisit.countDocuments({ ...match, startedAt: { $gte: startOfMonth } }),
    // متوسط الزيارات لكل عميل يُحسب فقط للعملاء يلي عندهم عضوية ٨ أسابيع على الأقل
    // (زي ما يطلب السبيك) عشان الرقم يكون ذو دلالة إحصائية
    CustomerProfile.find({ ...match, createdAt: { $lte: eightWeeksAgo } }).select("visitsCount"),
    CustomerProfile.find(match)
      .sort({ visitsCount: -1 })
      .limit(10)
      .populate("customerId", "name phone"),
    // توزيع الزيارات على مدار اليوم (كل التاريخ) - لحساب "أفضل وقت للزيارة" القديم (توافقية)
    BotVisit.aggregate([{ $match: match }, { $group: { _id: { $hour: "$startedAt" }, count: { $sum: 1 } } }]),
    // أفضل/أسوأ وقت زيارة - يومي/أسبوعي/شهري (كل واحد بفترته التقويمية الخاصة فيه)
    bestWorstHoursFor(establishmentId, startOfDay),
    bestWorstHoursFor(establishmentId, startOfWeek),
    bestWorstHoursFor(establishmentId, startOfMonth),
    // نقاط تم استبدالها فعليًا (من سجل العمليات type=redeem) - نفس منطق
    // superAdmin.controller.js بس مقيّد بمنشأة وحدة، عشان أدمن المنشأة (مش
    // بس super_admin) يقدر يشوف نسبة الاستبدال الحقيقية بلوحته
    Transaction.aggregate([
      { $match: { establishmentId, type: "redeem" } },
      { $group: { _id: null, totalPointsRedeemed: { $sum: "$pointsSpent" } } },
    ]),
  ]);

  const pointsRedeemed = redeemedAgg[0]?.totalPointsRedeemed || 0;

  const avgVisitsPerCustomer = eligibleForAvg.length
    ? Number((eligibleForAvg.reduce((sum, p) => sum + (p.visitsCount || 0), 0) / eligibleForAvg.length).toFixed(1))
    : 0;

  const mostActiveCustomers = mostActiveProfiles
    .filter((p) => p.visitsCount > 0)
    .map((p) => ({
      customerId: p.customerId?._id,
      name: p.customerId?.name || null,
      phone: p.customerId?.phone || null,
      visitsCount: p.visitsCount,
      lastVisitAt: p.lastVisitAt,
    }));

  // "أفضل وقت للزيارة" (توافقية قديمة) = الساعة (٠-٢٣) يلي فيها أكبر عدد زيارات تاريخياً
  let bestVisitHour = null;
  if (hourCounts.length > 0) {
    const top = hourCounts.reduce((max, r) => (r.count > max.count ? r : max), hourCounts[0]);
    bestVisitHour = { hour: top._id, label: hourLabel(top._id), count: top.count };
  }

  return ApiResponse(res, 200, {
    newCustomers: { thisWeek: newThisWeek, thisMonth: newThisMonth },
    returningCustomers: returningCustomersCount,
    totalCustomers: totalCustomersCount,
    totalVisits: { thisWeek: visitsThisWeek, thisMonth: visitsThisMonth },
    pointsRedeemed,
    avgVisitsPerCustomer: {
      value: avgVisitsPerCustomer,
      basedOnCustomers: eligibleForAvg.length,
      note: "محسوب فقط للعملاء المسجلين منذ ٨ أسابيع أو أكثر",
    },
    mostActiveCustomers,
    bestVisitHour,
    // أفضل/أسوأ وقت زيارة لكل مستوى زمني - كل وحدة فيها القائمة كاملة (hours)
    // + best/worst، عشان الكارد والديالوغ التفصيلي المرتبطين فيها بالواجهة
    visitTimes: { day: visitTimesDay, week: visitTimesWeek, month: visitTimesMonth },
  });
});

// بيحسب مفتاح "الحاوية الزمنية" (bucket) يلي بينتمي إلها تاريخ معيّن، حسب
// المستوى المطلوب (يومي/أسبوعي/شهري). للأسبوعي: بنستخدم بداية الأسبوع
// (الأحد) كمفتاح. للشهري: "YYYY-MM".
function bucketKeyFor(date, granularity) {
  const d = new Date(date);
  if (granularity === "month") {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  if (granularity === "week") {
    const weekStart = new Date(d);
    weekStart.setHours(0, 0, 0, 0);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay()); // الأحد بداية الأسبوع
    return weekStart.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10); // يومي
}

// بيبني قائمة مفاتيح buckets متتالية (بدون فجوات) من أقدم فترة لهلق، حسب
// المستوى المطلوب. periods = كم bucket نرجع لورا (مثلاً ١٤ يوم، أو ٨ أسابيع،
// أو ٦ أشهر).
function buildBucketKeys(granularity, periods) {
  const keys = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (granularity === "month") {
    for (let i = periods - 1; i >= 0; i -= 1) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      keys.push(bucketKeyFor(d, "month"));
    }
  } else if (granularity === "week") {
    const thisWeekStart = new Date(today);
    thisWeekStart.setDate(thisWeekStart.getDate() - thisWeekStart.getDay());
    for (let i = periods - 1; i >= 0; i -= 1) {
      const d = new Date(thisWeekStart);
      d.setDate(d.getDate() - i * 7);
      keys.push(bucketKeyFor(d, "week"));
    }
  } else {
    for (let i = periods - 1; i >= 0; i -= 1) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      keys.push(bucketKeyFor(d, "day"));
    }
  }
  return keys;
}

function windowStartFor(granularity, periods) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (granularity === "month") return new Date(today.getFullYear(), today.getMonth() - (periods - 1), 1);
  if (granularity === "week") {
    const d = new Date(today);
    d.setDate(d.getDate() - d.getDay() - (periods - 1) * 7);
    return d;
  }
  const d = new Date(today);
  d.setDate(d.getDate() - (periods - 1));
  return d;
}

const GRANULARITY_DEFAULT_PERIODS = { day: 14, week: 8, month: 6 };
const ACTIVITY_TIER_KEYS = ["new", "hesitant", "active", "loyal", "ambassador"];

// GET /api/analytics/trend?granularity=day|week|month&periods=N
//
// سلسلة زمنية بمستوى تجميع قابل للاختيار (يومي/أسبوعي/شهري)، بتعرض تركيبة
// الزيارات حسب تصنيف نشاط العميل الحالي (activityTier) بدل عدد خام بس -
// كل زيارة بهاي الفترة بتُنسب لتصنيف العميل يلي زار (سفير/وفي/نشط..)،
// بالإضافة لعدد العملاء الجدد (تسجيل جديد) وعدد الزيارات المتكررة (زيارات
// من عملاء مسجّلين من قبل). كمان بترجع أعلى وأقل bucket من ناحية عدد
// الزيارات (extremes) عشان كرت "أكبر/أقل عدد زيارات".
//
// ملاحظة مهمة: التصنيف المعروض هو تصنيف العميل الحالي (وقت الاستعلام)، مش
// تصنيفه التاريخي وقت الزيارة نفسها - ما في عندنا لقطة يومية محفوظة
// للتصنيف القديم، فهاي أفضل تقريب متوفر بالبيانات الحالية.
const getVisitsTrend = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const granularity = ["day", "week", "month"].includes(req.query.granularity) ? req.query.granularity : "day";
  const periods = Math.min(Math.max(Number(req.query.periods) || GRANULARITY_DEFAULT_PERIODS[granularity], 4), 36);

  const windowStart = windowStartFor(granularity, periods);

  const [botVisits, purchases, profiles] = await Promise.all([
    BotVisit.find({ establishmentId, startedAt: { $gte: windowStart } }).select("customerId startedAt").lean(),
    Transaction.find({ establishmentId, type: "purchase", createdAt: { $gte: windowStart } })
      .select("customerId createdAt")
      .lean(),
    CustomerProfile.find({ establishmentId }).select("customerId activityTier createdAt").lean(),
  ]);

  const profileByCustomer = new Map(profiles.map((p) => [String(p.customerId), p]));

  const bucketKeys = buildBucketKeys(granularity, periods);
  const buckets = new Map(
    bucketKeys.map((key) => [
      key,
      { tiers: Object.fromEntries(ACTIVITY_TIER_KEYS.map((t) => [t, 0])), newVisits: 0, returningVisits: 0 },
    ])
  );

  const visitEvents = [
    ...botVisits.map((v) => ({ customerId: v.customerId, at: v.startedAt })),
    ...purchases.map((p) => ({ customerId: p.customerId, at: p.createdAt })),
  ];

  for (const ev of visitEvents) {
    const key = bucketKeyFor(ev.at, granularity);
    const bucket = buckets.get(key);
    if (!bucket) continue; // خارج نطاق الـ buckets المطلوبة (نظرياً ما لازم يصير)

    const profile = profileByCustomer.get(String(ev.customerId));
    const tier = profile?.activityTier && ACTIVITY_TIER_KEYS.includes(profile.activityTier) ? profile.activityTier : "new";
    bucket.tiers[tier] += 1;

    // "زيارة جديدة" = صارت بنفس الـ bucket يلي انسجل فيه العميل لأول مرة
    const signedUpInSameBucket = profile?.createdAt && bucketKeyFor(profile.createdAt, granularity) === key;
    if (signedUpInSameBucket) bucket.newVisits += 1;
    else bucket.returningVisits += 1;
  }

  // عدد التسجيلات الجديدة الفعلية بكل bucket (بغض النظر إذا زاروا أو لأ)
  const newCustomersByBucket = new Map(bucketKeys.map((k) => [k, 0]));
  for (const p of profiles) {
    if (!p.createdAt) continue;
    const key = bucketKeyFor(p.createdAt, granularity);
    if (newCustomersByBucket.has(key)) newCustomersByBucket.set(key, newCustomersByBucket.get(key) + 1);
  }

  const trend = bucketKeys.map((key) => {
    const b = buckets.get(key);
    const totalVisits = b.newVisits + b.returningVisits;
    return {
      bucket: key,
      tiers: b.tiers,
      newCustomers: newCustomersByBucket.get(key) || 0,
      newVisits: b.newVisits,
      returningVisits: b.returningVisits,
      totalVisits,
    };
  });

  // أعلى وأقل bucket من ناحية إجمالي الزيارات - لكرت "أكبر/أقل عدد زيارات"
  let best = trend[0];
  let worst = trend[0];
  for (const t of trend) {
    if (t.totalVisits > best.totalVisits) best = t;
    if (t.totalVisits < worst.totalVisits) worst = t;
  }

  return ApiResponse(res, 200, {
    granularity,
    periods,
    trend,
    extremes: {
      best: best ? { bucket: best.bucket, count: best.totalVisits } : null,
      worst: worst ? { bucket: worst.bucket, count: worst.totalVisits } : null,
    },
  });
});

// GET /api/analytics/bot-engagement?days=30   (التفاعل مع بوت الواتساب:
// معدل إرسال الصور، معدل التقييم، وحصة النقاط المحسوبة عن طريق البوت
// "كاجو" - الصور التلقائية وتقييمات الرضا - من إجمالي النقاط الصادرة)
const getBotEngagement = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 180);
  const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const match = { establishmentId, createdAt: { $gte: windowStart } };

  const [visitsInWindow, mealPhotos, feedbackInWindow, mealPhotoPoints, transactionPoints] = await Promise.all([
    BotVisit.countDocuments({ establishmentId, startedAt: { $gte: windowStart } }),
    MealPhoto.find(match).select("pointsAwarded"),
    Feedback.find(match).select("ratingValue"),
    MealPhoto.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$pointsAwarded" } } }]),
    Transaction.aggregate([
      { $match: { establishmentId, type: "purchase", createdAt: { $gte: windowStart } } },
      { $group: { _id: null, total: { $sum: "$pointsEarned" } } },
    ]),
  ]);

  const ratedFeedback = feedbackInWindow.filter((f) => f.ratingValue !== null && f.ratingValue !== undefined);
  const avgRating = ratedFeedback.length
    ? Number((ratedFeedback.reduce((sum, f) => sum + f.ratingValue, 0) / ratedFeedback.length).toFixed(2))
    : null;

  const photoRate = visitsInWindow > 0 ? Math.min(100, Number(((mealPhotos.length / visitsInWindow) * 100).toFixed(1))) : 0;
  // "معدل التقييم" لازم يعتمد بس على الردود يلي فيها رقم تقييم فعلي (١-٥)،
  // مش كل رسائل الرأي عموماً - وإلا بيصير تناقض (نسبة عالية بدون أي متوسط
  // تقييم فعلي معروض، لأنه ما في أرقام أصلاً وراها).
  const ratingRate = visitsInWindow > 0 ? Math.min(100, Number(((ratedFeedback.length / visitsInWindow) * 100).toFixed(1))) : 0;

  const pointsFromBot = mealPhotoPoints[0]?.total || 0;
  const pointsFromPurchases = transactionPoints[0]?.total || 0;
  const totalPoints = pointsFromBot + pointsFromPurchases;
  const botPointsShare = totalPoints > 0 ? Number(((pointsFromBot / totalPoints) * 100).toFixed(1)) : 0;

  return ApiResponse(res, 200, {
    days,
    engineName: "كاجو", // اسم محرك النظام (بوت الواتساب) اللي بيحسب النقاط تلقائياً
    visitsInWindow,
    photos: { count: mealPhotos.length, rate: photoRate },
    ratings: { count: ratedFeedback.length, totalFeedbackCount: feedbackInWindow.length, rate: ratingRate, avgRating },
    points: { fromBot: pointsFromBot, fromPurchases: pointsFromPurchases, total: totalPoints, botSharePercent: botPointsShare },
  });
});

// GET /api/analytics/restaurant-rating   (لمحة عن تقييم المطعم - مبنية على
// تقييمات كل عملاء المنشأة عبر البوت، بغض النظر عن شريحتهم/تصنيفهم)
const getRestaurantRating = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;

  // منجيب كل آراء العملاء (مش بس يلي فيها رقم تقييم صريح 1-5) - لأنه
  // سؤال البوت نفسه ("كيف كانت تجربتك؟ في ملاحظات/شكاوى/مقترحات؟") سؤال
  // مفتوح، مش بيطلب رقم، فأغلب الردود الحقيقية نصية بدون رقم واضح جوّاها
  const feedbackList = await Feedback.find({ establishmentId })
    .sort({ createdAt: -1 })
    .populate("customerId", "name phone");

  // المتوسط الرقمي (X من ٥) بس من الآراء يلي فعلياً فيها رقم صريح -
  // ممكن يطلع null لو ولا حد كتب رقم بعد، بس هيك أدق من احتساب كل شي
  const ratedFeedback = feedbackList.filter((f) => f.ratingValue !== null && f.ratingValue !== undefined);
  const avgRating = ratedFeedback.length
    ? Number((ratedFeedback.reduce((sum, f) => sum + f.ratingValue, 0) / ratedFeedback.length).toFixed(2))
    : null;

  const raterIds = new Set(feedbackList.map((f) => String(f.customerId?._id)));

  return ApiResponse(res, 200, {
    ratingsCount: feedbackList.length,
    ratersCount: raterIds.size,
    avgRating,
    recentRatings: feedbackList.slice(0, 100).map((f) => ({
      customerName: f.customerId?.name || null,
      rating: f.ratingValue,
      message: f.message,
      createdAt: f.createdAt,
    })),
  });
});

// بيرتب مجموعة عناصر حسب "الأفضل أول" (compareBestFirst) وبيوزع عليهم
// درجة من ١-٥ حسب موقعهم النسبي (quintile) - درجة ٥ لأفضل ٢٠٪، درجة ١
// لأسوأ ٢٠٪. مستخدمة لحساب درجات R/F/M بتحليل RFM.
function scoreByRank(items, compareBestFirst) {
  const n = items.length;
  if (n === 0) return [];
  const order = items.map((_, i) => i).sort((a, b) => compareBestFirst(items[a], items[b]));
  const scores = new Array(n);
  order.forEach((originalIdx, rank) => {
    const score = 5 - Math.floor((rank / n) * 5);
    scores[originalIdx] = Math.max(1, Math.min(5, score));
  });
  return scores;
}

// خريطة تصنيف RFM قياسية (Recency score × Frequency score) - أسماء
// الشرائح شائعة بأدبيات RFM، مترجمة للعربي. مختلفة تماماً عن activityTier
// (سفير/وفي/نشط..) المستخدم بباقي الموقع - هاي طبقة تحليل كمي إضافية.
const RFM_SEGMENT_LABELS = {
  champions: "أبطال",
  cant_lose: "ما ينفعش نخسرهم",
  at_risk: "معرّضون للفقد (RFM)",
  hibernating: "خاملون",
  new: "عملاء جدد",
  potential: "واعدون",
  loyal: "موالون",
  need_attention: "بحاجة متابعة",
  lost: "مفقودون تماماً",
};

function computeRfmSegment(r, f) {
  if (r === 1 && f === 1) return "lost";
  if (r <= 2 && f >= 4) return "cant_lose";
  if (r <= 2 && f >= 3) return "at_risk";
  if (r <= 2) return "hibernating";
  if (r >= 4 && f >= 4) return "champions";
  if (r >= 4 && f === 1) return "new";
  if (r >= 4) return "potential";
  if (f >= 3) return "loyal";
  return "need_attention";
}

// GET /api/analytics/rfm   (تحليل RFM حقيقي: Recency (أيام منذ آخر زيارة)،
// Frequency (عدد الزيارات)، Monetary (إجمالي الإنفاق) - درجة ١-٥ لكل واحد
// لكل عميل، وتصنيف RFM قياسي مبني عليهم. هاي طبقة تحليل كمّي منفصلة عن
// activityTier/recencyStatus المعروضين بباقي الموقع، مش نفس البيانات.)
const getRfmAnalysis = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;

  const [profiles, monetaryAgg] = await Promise.all([
    CustomerProfile.find({ establishmentId }).populate("customerId", "name phone"),
    Transaction.aggregate([
      { $match: { establishmentId, type: "purchase" } },
      { $group: { _id: "$customerId", total: { $sum: "$amount" } } },
    ]),
  ]);

  const monetaryByCustomer = new Map(monetaryAgg.map((m) => [String(m._id), m.total]));

  const rows = profiles.map((p) => {
    const lastActivity = p.lastVisitAt || p.lastPurchaseAt || p.createdAt;
    const recencyDays = Math.max(0, Math.floor((Date.now() - new Date(lastActivity).getTime()) / (1000 * 60 * 60 * 24)));
    return {
      customerId: p.customerId?._id,
      name: p.customerId?.name || null,
      phone: p.customerId?.phone || null,
      recencyDays,
      frequency: p.visitsCount || 0,
      monetary: monetaryByCustomer.get(String(p.customerId?._id)) || 0,
    };
  });

  if (rows.length === 0) {
    return ApiResponse(res, 200, { customers: [], segmentSummary: [] });
  }

  const rScores = scoreByRank(rows, (a, b) => a.recencyDays - b.recencyDays); // أقل عدد أيام = أفضل
  const fScores = scoreByRank(rows, (a, b) => b.frequency - a.frequency); // أكتر زيارات = أفضل
  const mScores = scoreByRank(rows, (a, b) => b.monetary - a.monetary); // أكتر إنفاق = أفضل

  const customers = rows.map((row, i) => {
    const rScore = rScores[i];
    const fScore = fScores[i];
    const mScore = mScores[i];
    const segment = computeRfmSegment(rScore, fScore);
    return { ...row, rScore, fScore, mScore, segment, segmentLabel: RFM_SEGMENT_LABELS[segment] };
  });

  const segmentCounts = {};
  for (const c of customers) segmentCounts[c.segment] = (segmentCounts[c.segment] || 0) + 1;
  const segmentSummary = Object.entries(RFM_SEGMENT_LABELS).map(([key, label]) => ({
    key,
    label,
    count: segmentCounts[key] || 0,
  }));

  // الأبطال والعملاء يلي "ما ينفعش نخسرهم" أول شي - أهم شريحة تشوفها فوراً
  customers.sort((a, b) => b.rScore + b.fScore + b.mScore - (a.rScore + a.fScore + a.mScore));

  return ApiResponse(res, 200, { customers, segmentSummary });
});

// GET /api/analytics/visit-quality   (معدل مئوي واحد لـ"جودة الزيارات"،
// مزيج من ثلاث مكوّنات: تكرار الزيارة (recurrence) + التقييم (rating) +
// التفاعل مع البوت (engagement: إرسال صور/تقييمات نسبةً لعدد الزيارات).
// كل مكوّن بيتحول لنسبة من ١٠٠، والدرجة الإجمالية = متوسط المكوّنات
// المتوفرة فعلياً (لو مكوّن معينه ما عندوش بيانات كفاية، منستبعده من
// المتوسط بدل ما نحطله صفر ونشوّه الرقم الإجمالي).
const getVisitQualityScore = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 180);
  const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [totalCustomers, returningCustomers, visitsInWindow, mealPhotosInWindow, feedbackInWindow] =
    await Promise.all([
      CustomerProfile.countDocuments({ establishmentId }),
      CustomerProfile.countDocuments({ establishmentId, visitsCount: { $gt: 1 } }),
      BotVisit.countDocuments({ establishmentId, startedAt: { $gte: windowStart } }),
      MealPhoto.countDocuments({ establishmentId, createdAt: { $gte: windowStart } }),
      Feedback.find({ establishmentId, createdAt: { $gte: windowStart } }).select("ratingValue"),
    ]);

  // ١) مكوّن التكرار: نسبة العملاء يلي زاروا أكتر من مرة، من إجمالي العملاء
  const recurrenceScore = totalCustomers > 0 ? Number(((returningCustomers / totalCustomers) * 100).toFixed(1)) : null;

  // ٢) مكوّن التقييم: متوسط تقييم الرضا (١-٥) محوّل لنسبة من ١٠٠
  const ratedFeedback = feedbackInWindow.filter((f) => f.ratingValue !== null && f.ratingValue !== undefined);
  const avgRating = ratedFeedback.length
    ? Number((ratedFeedback.reduce((sum, f) => sum + f.ratingValue, 0) / ratedFeedback.length).toFixed(2))
    : null;
  const ratingScore = avgRating !== null ? Number(((avgRating / 5) * 100).toFixed(1)) : null;

  // ٣) مكوّن التفاعل: نسبة الزيارات يلي نتج عنها صورة وجبة أو تقييم فعلي
  // عن طريق البوت (متوسط معدل الصور ومعدل التقييم)
  const photoRate = visitsInWindow > 0 ? (mealPhotosInWindow / visitsInWindow) * 100 : null;
  const ratingRate = visitsInWindow > 0 ? (ratedFeedback.length / visitsInWindow) * 100 : null;
  const engagementScore =
    photoRate !== null && ratingRate !== null ? Number((Math.min(100, (photoRate + ratingRate) / 2)).toFixed(1)) : null;

  const components = [recurrenceScore, ratingScore, engagementScore].filter((v) => v !== null);
  const overallScore = components.length ? Math.round(components.reduce((s, v) => s + v, 0) / components.length) : null;

  return ApiResponse(res, 200, {
    days,
    overallScore,
    breakdown: {
      recurrence: { score: recurrenceScore, returningCustomers, totalCustomers },
      rating: { score: ratingScore, avgRating, ratedCount: ratedFeedback.length },
      engagement: {
        score: engagementScore,
        photoRate: photoRate !== null ? Number(photoRate.toFixed(1)) : null,
        ratingRate: ratingRate !== null ? Number(ratingRate.toFixed(1)) : null,
        visitsInWindow,
      },
    },
  });
});

// GET /api/analytics/points-breakdown   (توزيع مجموع النقاط الصادرة حسب
// مصدرها: زيارات (تسجيل/تواصل عبر البوت)، فاتورة (شراء فعلي)، صور وجبات،
// تفاعل (تقييم/شكوى عبر البوت)، إحالة (QR مشاهير/رابط دعوة أصدقاء - لسا
// صفر لحد ما ينبنى نظام الإحالة). المصادر الأربعة الأولى موجودة أصلاً
// كحقول منفصلة على BotVisit/Transaction، هون بس بنجمعهم على مستوى المنشأة.
const getPointsBreakdown = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;

  const [visitPointsAgg, invoicePointsAgg, referralPointsAgg] = await Promise.all([
    BotVisit.aggregate([
      { $match: { establishmentId } },
      {
        $group: {
          _id: null,
          visitPoints: { $sum: "$signupPoints" },
          photoPoints: { $sum: "$mealPhotoPoints" },
          engagementPoints: { $sum: "$ratingPoints" },
        },
      },
    ]),
    Transaction.aggregate([
      { $match: { establishmentId, type: "purchase" } },
      { $group: { _id: null, invoicePoints: { $sum: "$pointsEarned" } } },
    ]),
    CustomerProfile.aggregate([
      { $match: { establishmentId } },
      { $group: { _id: null, referralPoints: { $sum: "$referralPointsEarned" } } },
    ]),
  ]);

  const visitPoints = visitPointsAgg[0]?.visitPoints || 0;
  const photoPoints = visitPointsAgg[0]?.photoPoints || 0;
  const engagementPoints = visitPointsAgg[0]?.engagementPoints || 0;
  const invoicePoints = invoicePointsAgg[0]?.invoicePoints || 0;
  // نقاط الإحالة (QR مشاهير/رابط دعوة أصدقاء) - بتتراكم فعلياً على
  // CustomerProfile.referralPointsEarned لما صديق ينضم عن طريق رابط عميل
  // (شوف completeFirstVisitRegistration بـ whatsapp.service.js)
  const referralPoints = referralPointsAgg[0]?.referralPoints || 0;

  return ApiResponse(res, 200, {
    visitPoints,
    invoicePoints,
    photoPoints,
    referralPoints,
    engagementPoints,
    total: visitPoints + invoicePoints + photoPoints + referralPoints + engagementPoints,
  });
});

module.exports = {
  getOverview,
  getCustomerBehavior,
  getDashboardKpis,
  getVisitsTrend,
  getBotEngagement,
  getRestaurantRating,
  getRfmAnalysis,
  getVisitQualityScore,
  getPointsBreakdown,
};