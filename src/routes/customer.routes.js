const express = require("express");
const {
  createCustomer,
  listCustomers,
  getCustomer,
  updateCustomer,
  deleteCustomer,
  sendWhatsAppMessage,
  sendWebChatMessage,
  getAtRiskCustomers,
  getFrequentVisitAlerts,
} = require("../controllers/customer.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const validate = require("../middleware/validate.middleware");
const { createCustomerSchema, updateCustomerSchema } = require("../schemas/customer.schema");
const { objectIdParamsSchema } = require("../schemas/params.schema");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", validate(createCustomerSchema), createCustomer);
router.get("/", listCustomers);
// لازم قبل "/:id" وإلا إكسبرس رح يفهم "at-risk" كأنه :id
router.get("/at-risk", getAtRiskCustomers);
router.get("/frequent-visit-alerts", getFrequentVisitAlerts);
router.get("/:id", validate(objectIdParamsSchema), getCustomer);
router.patch("/:id", validate(updateCustomerSchema), updateCustomer);
router.delete("/:id", validate(objectIdParamsSchema), deleteCustomer);
router.post("/:id/message", validate(objectIdParamsSchema), sendWhatsAppMessage);
router.post("/:id/webchat-message", validate(objectIdParamsSchema), sendWebChatMessage);

module.exports = router;