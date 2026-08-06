const express = require("express");
const { listVisits } = require("../controllers/visit.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", listVisits);

module.exports = router;