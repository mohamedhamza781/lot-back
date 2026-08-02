const express = require("express");
const { createReward, listRewards, updateReward, deleteReward } = require("../controllers/reward.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", allowRoles("establishment_admin", "super_admin"), createReward);
router.get("/", listRewards);
router.patch("/:id", allowRoles("establishment_admin", "super_admin"), updateReward);
router.delete("/:id", allowRoles("establishment_admin", "super_admin"), deleteReward);

module.exports = router;
