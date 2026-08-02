const multer = require("multer");
const path = require("path");
const fs = require("fs");

// نفس مجلد صور الوجبة يلي بوت الواتساب بيستخدمه (uploads/meal-photos) -
// هيك أي صورة توصل من شات الويب بتتخزن بنفس المكان بالضبط، ونفس الرابط
// النسبي (/uploads/meal-photos/...) شغال زي ما هو من غير أي تعديل تاني
const UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads", "meal-photos");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    cb(null, unique);
  },
});

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function fileFilter(req, file, cb) {
  if (!ALLOWED_TYPES.includes(file.mimetype)) {
    return cb(new Error("نوع الصورة غير مدعوم — استخدم JPG أو PNG أو WEBP أو GIF"));
  }
  cb(null, true);
}

const uploadMealPhoto = multer({
  storage,
  fileFilter,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB - صور موبايل حديثة ممكن تكون أكبر من صور المنتجات
});

module.exports = uploadMealPhoto;