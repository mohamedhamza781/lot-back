// رفع الصور على Cloudinary بدل التخزين المحلي على قرص السيرفر - اختياري
// بالكامل، بيشتغل بس لو مفاتيح Cloudinary موجودة بملف .env
// (CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET).
// لو مش موجودة، النظام بيرجع لسلوكه القديم (تخزين محلي بمجلد uploads/ +
// خدمتها عن طريق express.static) من غير ما ينكسر أي شي - نفس فلسفة
// push.service.js مع مفاتيح VAPID بالضبط.
//
// فايدة Cloudinary: تخزين خارج السيرفر (ما بياخد مساحة قرصه)، توصيل عبر
// CDN عالمي (أسرع تحميل)، وتحويل/ضغط تلقائي إضافي من طرفهم فوق الضغط
// المحلي يلي عنا أصلاً (imageOptimize.middleware.js).
let cloudinaryClient = null;

function isConfigured() {
  return Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
}

function getClient() {
  if (cloudinaryClient) return cloudinaryClient;
  const { v2 } = require("cloudinary");
  v2.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  cloudinaryClient = v2;
  return cloudinaryClient;
}

// بترفع ملف محلي (مسار على القرص، بعد ما multer حفظه ومرّ بالضغط أصلاً)
// على Cloudinary، وبترجع الرابط النهائي (https مباشر لـCDN تبعهم). لو
// نجح الرفع، الأفضل نمسح النسخة المحلية بعدين (شوف deleteLocalAfterUpload
// بمكان الاستخدام) عشان ما نخزن نسختين لنفس الصورة بالمجان.
async function uploadImage(localFilePath, folder = "lotality") {
  if (!isConfigured()) return null;
  const client = getClient();
  const result = await client.uploader.upload(localFilePath, {
    folder,
    resource_type: "image",
  });
  return result.secure_url;
}

module.exports = { isConfigured, uploadImage };