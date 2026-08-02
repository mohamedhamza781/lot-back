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

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/overview", getOverview);
router.get("/dashboard-kpis", getDashboardKpis);
router.get("/trend", getVisitsTrend);
router.get("/bot-engagement", getBotEngagement);
router.get("/restaurant-rating", getRestaurantRating);
router.get("/rfm", getRfmAnalysis);
router.get("/visit-quality", getVisitQualityScore);
router.get("/points-breakdown", getPointsBreakdown);
router.get("/customers/:id", getCustomerBehavior);

module.exports = router;