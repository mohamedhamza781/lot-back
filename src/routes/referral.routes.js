const express = require("express");
const {
  createCelebrityCode,
  listCelebrityCodes,
  toggleCelebrityCode,
  getOrCreateCustomerCode,
} = require("../controllers/referral.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/celebrity", createCelebrityCode);
router.get("/celebrity", listCelebrityCodes);
router.patch("/celebrity/:id/toggle", toggleCelebrityCode);
router.get("/customer/:customerId", getOrCreateCustomerCode);

module.exports = router;