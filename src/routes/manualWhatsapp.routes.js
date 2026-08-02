const express = require("express");
const { getStatus, connect, disconnect } = require("../controllers/manualWhatsapp.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/status", getStatus);
router.post("/connect", connect);
router.post("/disconnect", disconnect);

module.exports = router;