const express = require("express");
const { listMealPhotos } = require("../controllers/mealPhoto.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", listMealPhotos);

module.exports = router;