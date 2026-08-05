const express = require("express");
const {
  submitMealPhoto,
  getAccount,
  getInfo,
  uploadAvatar,
  getVapidPublicKey,
  subscribePush,
  getManifest,
  getFallbackIcon,
  getQrCode,
  recoverAccount,
} = require("../controllers/webChat.controller");
const uploadMealPhoto = require("../middleware/webChatUpload.middleware");
const optimizeUploadedImage = require("../middleware/imageOptimize.middleware.js");
const { publicLeadLimiter } = require("../middleware/rateLimit.middleware");

const router = express.Router();

// ما في auth هون خالص - نفس منطق راوتات المنيو العامة (public.routes.js)،
// شات الويب بيتفتح مباشرة من زبون خارجي بدون تسجيل دخول. apiLimiter العام
// مطبّق أصلاً على /api كامل بـ app.js، فما في داعي نكرره هون
router.get("/push/vapid-public-key", getVapidPublicKey);

router.get("/:slug/manifest.json", getManifest);
router.get("/:slug/fallback-icon.svg", getFallbackIcon);
router.get("/:slug/info", getInfo);
router.get("/:slug/qr-code", getQrCode);
router.get("/:slug/account", getAccount);
router.get("/:slug/recover", recoverAccount);
router.post("/:slug/push-subscribe", subscribePush);

router.post(
  "/:slug/avatar",
  publicLeadLimiter,
  (req, res, next) => {
    uploadMealPhoto.single("image")(req, res, (err) => {
      if (err) return next(err);
      next();
    });
  },
  optimizeUploadedImage,
  uploadAvatar
);

router.post(
  "/:slug/photo",
  publicLeadLimiter,
  (req, res, next) => {
    uploadMealPhoto.single("image")(req, res, (err) => {
      if (err) return next(err);
      next();
    });
  },
  optimizeUploadedImage,
  submitMealPhoto
);

module.exports = router;