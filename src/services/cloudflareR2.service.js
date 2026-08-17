// رفع الصور على Cloudflare R2 بدل التخزين المحلي على قرص السيرفر - اختياري
// بالكامل، بيشتغل بس لو مفاتيح R2 موجودة بملف .env (CLOUDFLARE_R2_ACCOUNT_ID /
// CLOUDFLARE_R2_ACCESS_KEY_ID / CLOUDFLARE_R2_SECRET_ACCESS_KEY /
// CLOUDFLARE_R2_BUCKET_NAME / CLOUDFLARE_R2_PUBLIC_URL). لو مش موجودة، النظام
// بيرجع لسلوكه القديم (تخزين محلي بمجلد uploads/ + خدمتها عن طريق
// express.static) من غير ما ينكسر أي شي - نفس فلسفة cloudinary.service.js
// وpush.service.js مع مفاتيح VAPID بالضبط.
//
// R2 متوافق مع S3 API، فمنستخدم @aws-sdk/client-s3 العادي بس بنغيّر الـ
// endpoint لعنوان حساب Cloudflare. فايدة R2 عن Cloudinary: بدون رسوم إخراج
// بيانات (egress) خالص، مساحة مجانية أكبر (10GB)، وبيتكامل طبيعي مع باقي
// خدمات Cloudflare (لو الدومين والـ DNS صاروا عندهن كمان).
const path = require("path");
const crypto = require("crypto");

let s3Client = null;

function isConfigured() {
  return Boolean(
    process.env.CLOUDFLARE_R2_ACCOUNT_ID &&
      process.env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
      process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY &&
      process.env.CLOUDFLARE_R2_BUCKET_NAME &&
      process.env.CLOUDFLARE_R2_PUBLIC_URL
  );
}

function getClient() {
  if (s3Client) return s3Client;
  const { S3Client } = require("@aws-sdk/client-s3");
  s3Client = new S3Client({
    region: "auto",
    endpoint: `https://${process.env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
    },
  });
  return s3Client;
}

// بترفع ملف محلي (مسار على القرص، بعد ما multer حفظه ومرّ بالضغط أصلاً) على
// R2، وبترجع الرابط النهائي (https مباشر - إما دومين مخصّص وصلته بالـ bucket،
// أو رابط r2.dev العام). لو نجح الرفع، الأفضل نمسح النسخة المحلية بعدين (شوف
// deleteLocalAfterUpload بمكان الاستخدام) عشان ما نخزن نسختين لنفس الصورة.
async function uploadImage(localFilePath, folder = "lotality") {
  if (!isConfigured()) return null;
  const { PutObjectCommand } = require("@aws-sdk/client-s3");
  const fs = require("fs/promises");

  const client = getClient();
  const ext = path.extname(localFilePath) || ".jpg";
  const key = `${folder}/${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;
  const body = await fs.readFile(localFilePath);

  const contentTypeMap = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };

  await client.send(
    new PutObjectCommand({
      Bucket: process.env.CLOUDFLARE_R2_BUCKET_NAME,
      Key: key,
      Body: body,
      ContentType: contentTypeMap[ext.toLowerCase()] || "application/octet-stream",
    })
  );

  // CLOUDFLARE_R2_PUBLIC_URL بدون / بالآخر، مثلاً:
  // https://pub-xxxxxxxx.r2.dev  أو  https://images.kajo.app (دومين مخصّص)
  const base = process.env.CLOUDFLARE_R2_PUBLIC_URL.replace(/\/$/, "");
  return `${base}/${key}`;
}

module.exports = { isConfigured, uploadImage };