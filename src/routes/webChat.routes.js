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
const { publicLeadLimiter, mealPhotoLimiter } = require("../middleware/rateLimit.middleware");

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
// publicLeadLimiter هون مهم بشكل خاص (على عكس باقي راوتات الـGET فوق):
// هاد endpoint بيبحث برقم هاتف، فبدون حد لعدد المحاولات ممكن حدا يستخدمه
// لـ"تخمين" أرقام هواتف عملاء موجودين فعلاً (enumeration attack)
router.get("/:slug/recover", publicLeadLimiter, recoverAccount);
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
  mealPhotoLimiter,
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