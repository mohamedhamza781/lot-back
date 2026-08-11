const express = require("express");
const {
  getPointsRule,
  updatePointsRule,
  listCustomersWithPoints,
  sendPercentageGift,
} = require("../controllers/pointsRule.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", getPointsRule);
router.patch("/", allowRoles("establishment_admin", "super_admin"), updatePointsRule);
router.get("/customers", listCustomersWithPoints);
router.post("/send-percentage-gift", allowRoles("establishment_admin", "super_admin"), sendPercentageGift);

module.exports = router;