const express = require("express");
const { listNotifications, markAsRead, markAllAsRead } = require("../controllers/notification.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", listNotifications);
router.patch("/read-all", markAllAsRead);
router.patch("/:id/read", markAsRead);

module.exports = router;