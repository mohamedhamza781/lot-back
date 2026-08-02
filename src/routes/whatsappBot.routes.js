const express = require("express");
const {
  getBotStatus,
  logoutBot,
  getMode,
  setMode,
  listEstablishmentConnections,
  connectEstablishmentBot,
  disconnectEstablishmentBot,
  getJoinInfo,
} = require("../controllers/whatsappBot.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect);

// حالة/تشغيل الاتصال المشترك - سوبر أدمن بس (توافق رجعي)
router.get("/status", allowRoles("super_admin"), getBotStatus);
router.post("/logout", allowRoles("super_admin"), logoutBot);

// وضع المنصة (مشترك ↔ لكل منشأة رقمها) - سوبر أدمن بس
router.get("/mode", allowRoles("super_admin"), getMode);
router.post("/mode", allowRoles("super_admin"), setMode);

// إدارة اتصال كل منشأة على حدا - سوبر أدمن بس
router.get("/establishments", allowRoles("super_admin"), listEstablishmentConnections);
router.post("/establishments/:id/connect", allowRoles("super_admin"), connectEstablishmentBot);
router.post("/establishments/:id/disconnect", allowRoles("super_admin"), disconnectEstablishmentBot);

// رابط/QR انضمام منشأة معينة (للعملاء) - صاحب المنشأة أو السوبر أدمن
router.get("/join/:establishmentId", resolveTenant, getJoinInfo);

module.exports = router;