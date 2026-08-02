const express = require("express");
const { recordPurchase, redeemReward, redeemForDiscount, listTransactions } = require("../controllers/transaction.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const validate = require("../middleware/validate.middleware");
const { recordPurchaseSchema, redeemRewardSchema, redeemForDiscountSchema } = require("../schemas/transaction.schema");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/purchase", validate(recordPurchaseSchema), recordPurchase);
router.post("/redeem", validate(redeemRewardSchema), redeemReward);
router.post("/redeem-discount", validate(redeemForDiscountSchema), redeemForDiscount);
router.get("/", listTransactions);

module.exports = router;