const express = require("express");
const { listConversations, getConversation, deleteConversation } = require("../controllers/conversation.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", listConversations);
router.get("/:waId", getConversation);
router.delete("/:waId", deleteConversation);

module.exports = router;