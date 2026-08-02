const express = require("express");
const { createCoupon, listCoupons, updateCoupon, deleteCoupon, getCustomersOverview } = require("../controllers/coupon.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", allowRoles("establishment_admin", "super_admin"), createCoupon);
router.get("/", listCoupons);
router.get("/customers-overview", getCustomersOverview);
router.patch("/:id", allowRoles("establishment_admin", "super_admin"), updateCoupon);
router.delete("/:id", allowRoles("establishment_admin", "super_admin"), deleteCoupon);

module.exports = router;