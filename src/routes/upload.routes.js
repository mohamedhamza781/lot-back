const express = require("express");
const fs = require("fs/promises");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const upload = require("../middleware/upload.middleware");
const optimizeUploadedImage = require("../middleware/imageOptimize.middleware.js");
const cloudflareR2Service = require("../services/cloudflareR2.service");
const ApiResponse = require("../utils/ApiResponse");
const ApiError = require("../utils/ApiError");

const router = express.Router();

router.use(protect, allowRoles("super_admin", "establishment_admin"));

// POST /api/uploads/image   (form-data, field name: "image")
router.post("/image", (req, res, next) => {
  upload.single("image")(req, res, async (err) => {
    if (err) return next(new ApiError(400, err.message || "تعذّر رفع الصورة"));
    if (!req.file) return next(new ApiError(400, "لازم ترفق صورة"));

    await new Promise((resolve) => optimizeUploadedImage(req, res, resolve));

    try {
      // لو Cloudflare R2 مضبوط (شوف cloudflareR2.service.js)، منرفع الصورة
      // المضغوطة إله ونستخدم رابطه (CDN) بدل التخزين المحلي، وبعدين
      // منمسح النسخة المحلية عشان ما تضل مكررة بالمجان. لو مش مضبوط،
      // بنكمل بالسلوك القديم (تخزين محلي + express.static)
      if (cloudflareR2Service.isConfigured()) {
        const cloudUrl = await cloudflareR2Service.uploadImage(req.file.path, "lotality/products");
        fs.unlink(req.file.path).catch(() => {});
        return ApiResponse(res, 201, { url: cloudUrl }, "تم رفع الصورة");
      }
    } catch (uploadErr) {
      console.error("upload.routes: فشل الرفع على Cloudflare R2، رح نستخدم التخزين المحلي:", uploadErr.message);
      // منكمل بالتخزين المحلي تحت بدل ما نفشل الطلب بالكامل
    }

    // بيرجع مسار نسبي (يخدمه express.static)، الفرونت بيضيف عليه origin الباك إند
    const url = `/uploads/products/${req.file.filename}`;
    return ApiResponse(res, 201, { url }, "تم رفع الصورة");
  });
});

module.exports = router;