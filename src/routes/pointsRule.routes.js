const express = require("express");
const { getPointsRule, updatePointsRule } = require("../controllers/pointsRule.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", getPointsRule);
router.patch("/", allowRoles("establishment_admin", "super_admin"), updatePointsRule);

module.exports = router;
