const express = require("express");
const {
  getOverview,
  getCustomerBehavior,
  getDashboardKpis,
  getVisitsTrend,
  getBotEngagement,
  getRestaurantRating,
  getRfmAnalysis,
  getVisitQualityScore,
  getPointsBreakdown,
} = require("../controllers/analytics.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const { cacheRoute } = require("../middleware/cache.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

// تحليلات كتير منها aggregation ثقيلة على Mongo وبتتفتح كتير (كل ما صاحب
// المطعم يفتح صفحة "التحليلات" أو يبدّل تاب) وبتتغيّر بالثانية مش أكتر من
// مرة كل دقيقة فعلياً - TTL أطول شوي من باقي endpoints الداشبورد (٤٥ ثانية)
router.get("/overview", cacheRoute("analytics-overview", 45), getOverview);
router.get("/dashboard-kpis", cacheRoute("analytics-kpis", 45), getDashboardKpis);
router.get("/trend", cacheRoute("analytics-trend", 45), getVisitsTrend);
router.get("/bot-engagement", cacheRoute("analytics-bot", 45), getBotEngagement);
router.get("/restaurant-rating", cacheRoute("analytics-rating", 45), getRestaurantRating);
router.get("/rfm", cacheRoute("analytics-rfm", 45), getRfmAnalysis);
router.get("/visit-quality", cacheRoute("analytics-visit-quality", 45), getVisitQualityScore);
router.get("/points-breakdown", cacheRoute("analytics-points", 45), getPointsBreakdown);
router.get("/customers/:id", getCustomerBehavior);

module.exports = router;