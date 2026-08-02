const express = require("express");
const { createPromotion, listPromotions, updatePromotion, deletePromotion } = require("../controllers/promotion.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", allowRoles("establishment_admin", "super_admin"), createPromotion);
router.get("/", listPromotions);
router.patch("/:id", allowRoles("establishment_admin", "super_admin"), updatePromotion);
router.delete("/:id", allowRoles("establishment_admin", "super_admin"), deletePromotion);

module.exports = router;