const express = require("express");

const router = express.Router();

router.use("/auth", require("./auth.routes"));
router.use("/establishments", require("./establishment.routes"));
router.use("/customers", require("./customer.routes"));
router.use("/points-rule", require("./pointsRule.routes"));
router.use("/rewards", require("./reward.routes"));
router.use("/categories", require("./category.routes"));
router.use("/products", require("./product.routes"));
router.use("/transactions", require("./transaction.routes"));
router.use("/super-admin", require("./superAdmin.routes"));
router.use("/users", require("./user.routes"));
router.use("/uploads", require("./upload.routes"));
router.use("/whatsapp-bot", require("./whatsappBot.routes"));
router.use("/manual-whatsapp", require("./manualWhatsapp.routes"));
router.use("/meal-photos", require("./mealPhoto.routes"));
router.use("/feedback", require("./feedback.routes"));
router.use("/order-entries", require("./orderEntry.routes"));
router.use("/analytics", require("./analytics.routes"));
router.use("/notifications", require("./notification.routes"));
router.use("/branches", require("./branch.routes"));
router.use("/coupons", require("./coupon.routes"));
router.use("/promotions", require("./promotion.routes"));
router.use("/referrals", require("./referral.routes"));
router.use("/visits", require("./visit.routes"));
router.use("/conversations", require("./conversation.routes"));

// راوتات عامة بدون تسجيل دخول - واجهة المنيو العامة
router.use("/public/menu", require("./public.routes"));
router.use("/web-chat", require("./webChat.routes"));

module.exports = router;