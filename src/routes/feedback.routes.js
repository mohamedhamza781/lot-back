const express = require("express");
const { listFeedback } = require("../controllers/feedback.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", listFeedback);

module.exports = router;
