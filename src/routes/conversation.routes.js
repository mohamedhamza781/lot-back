const express = require("express");
const { listConversations, getConversation, sendMessage, toggleChatOverride, manualVisit, deleteConversation } = require("../controllers/conversation.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const uploadMealPhoto = require("../middleware/webChatUpload.middleware");
const optimizeUploadedImage = require("../middleware/imageOptimize.middleware.js");

const router = express.Router();

router.use(protect, resolveTenant);

router.get("/", listConversations);
router.get("/:waId", getConversation);
router.post(
  "/:waId/message",
  (req, res, next) => {
    uploadMealPhoto.single("image")(req, res, (err) => {
      if (err) return next(err);
      next();
    });
  },
  optimizeUploadedImage,
  sendMessage
);
router.post("/:waId/chat-override", toggleChatOverride);
router.post("/:waId/manual-visit", manualVisit);
router.delete("/:waId", deleteConversation);

module.exports = router;