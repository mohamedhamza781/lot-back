const express = require("express");
const { getDialogConfig, submitMenuDialogLead } = require("../controllers/menuDialog.controller");
const { getPublicMenu } = require("../controllers/publicMenu.controller");
const { publicLeadLimiter } = require("../middleware/rateLimit.middleware");
const validate = require("../middleware/validate.middleware");
const { submitLeadSchema } = require("../schemas/publicMenu.schema");

const router = express.Router();

// ما في auth هون خالص - هاد بيتنادى من واجهة المنيو العامة مباشرة
router.get("/:slug", getPublicMenu);
router.get("/:slug/dialog-config", getDialogConfig);
router.post("/:slug/lead", publicLeadLimiter, validate(submitLeadSchema), submitMenuDialogLead);

module.exports = router;