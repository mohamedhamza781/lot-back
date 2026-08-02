const express = require("express");
const { getAllCustomers, getEstablishmentsSummary, getPlatformAnalytics, getPlatformTrend } = require("../controllers/superAdmin.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");

const router = express.Router();

router.use(protect, allowRoles("super_admin"));

router.get("/customers", getAllCustomers);
router.get("/establishments/summary", getEstablishmentsSummary);
router.get("/platform-analytics", getPlatformAnalytics);
router.get("/platform-trend", getPlatformTrend);

module.exports = router;