const fs = require("fs/promises");

// أقصى بعد (عرض أو طول) للصورة بعد الضغط - كافي جداً لأي استخدام بالموقع
// (منيو، شعارات، صور وجبات...)، وأصغر بكثير من صور موبايل حديثة يلي
// ممكن توصل ٤٠٠٠×٣٠٠٠ بكسل أو أكتر
const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 80;
const WEBP_QUALITY = 80;
const PNG_QUALITY = 80;

// middleware بعد multer مباشرة - بيصغّر/يضغط أي صورة مرفوعة قبل ما نخزّنها
// نهائياً بالقرص. بيقلّل حجم الملف كثير (أحياناً ١٠-٢٠ ضعف) من غير أثر
// محسوس على الجودة المرئية، وبالتالي تحميل أسرع للموقع عند العميل النهائي
// وتوفير مساحة تخزين. best-effort بحت: لو فشل الضغط لأي سبب (GIF متحركة،
// ملف تالف...)، منسيب الملف الأصلي زي ما هو بدل ما نكسر الرفع بالكامل.
async function optimizeUploadedImage(req, res, next) {
  if (!req.file) return next();

  try {
    const sharp = require("sharp");
    const { path: filePath, mimetype } = req.file;

    // GIF ممكن تكون متحركة - sharp بيعالجها كصورة ثابتة واحدة بس ويكسر
    // الحركة، فمنسيبها زي ما هي بدون معالجة
    if (mimetype === "image/gif") return next();

    const resized = await sharp(filePath)
      .rotate() // يحترم بيانات EXIF orientation - صور موبايل كتير بتوصل مقلوبة بدونها
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
      .toBuffer();

    // نعيد الترميز بنفس صيغة الملف الأصلية (بجودة مضغوطة) - عشان امتداد
    // الملف يضل زي ما هو (روابط ومنطق تاني بالنظام بيعتمد عليه)
    let processed;
    if (mimetype === "image/png") {
      processed = await sharp(resized).png({ quality: PNG_QUALITY, compressionLevel: 8 }).toBuffer();
    } else if (mimetype === "image/webp") {
      processed = await sharp(resized).webp({ quality: WEBP_QUALITY }).toBuffer();
    } else {
      // jpeg وأي صيغة تانية غير معروفة صراحة - منرجّعها jpeg مضغوطة
      processed = await sharp(resized).jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
    }

    // منستخدم الملف المضغوط بس لو فعلاً أصغر (نادراً جداً ممكن يطلع أكبر
    // بصور بسيطة جداً أصلاً) - منحمي من حالة نادرة نخسر فيها بدل ما نكسب
    if (processed.length < req.file.size) {
      await fs.writeFile(filePath, processed);
      req.file.size = processed.length;
    }
  } catch (err) {
    console.error("imageOptimize: فشل ضغط الصورة، رح نستخدم النسخة الأصلية:", err.message);
  }

  next();
}

module.exports = optimizeUploadedImage;