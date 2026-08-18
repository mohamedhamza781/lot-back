// 🩹 [هجرة صور محلية → R2] لما اشتغل النظام أول مرة (أو قبل ما تنضبط
// متغيرات CLOUDFLARE_R2_*)، صور كتير (منتجات، لوغو منشآت، صور بروفايل
// عملاء، صور وجبات) اتخزنت محلياً بمجلد uploads/ على قرص السيرفر. قرص
// Render (بدون Persistent Disk مدفوع) بينمسح بالكامل مع كل نشر (deploy)
// جديد - فأي رابط زي /uploads/products/xxx.jpg بيصير "مكسور" (404) بعد
// أول نشر بعد ما الصورة اتخزنت.
//
// هاد السكريبت بيدور على كل الروابط يلي لسا محلية (بتبلش بـ /uploads/) بكل
// الموديلات، وبيرفعها لـCloudflare R2 (لو مضبوط) ويحدّث الرابط بالداتابيز.
// ⚠️ شرط أساسي: لازم تشغّله *قبل* أي نشر جديد على Render (يعني وبعد ما
// تضبط متغيرات R2 مباشرة) - لأنه بيعتمد على إن الملفات لسا موجودة فعلياً
// على قرص السيرفر الحالي. لو القرص انمسح أصلاً (نشر صار قبل ما تشغّل
// السكريبت)، الصور القديمة انفقدت نهائياً وما في طريقة نرجعها - بس أي صورة
// جديدة من هلق وطالع رح تترفع مباشرة على R2 (شوف upload.routes.js
// وwebChat.controller.js) فما لازم تصير المشكلة تانية.
//
// الاستخدام (من مجلد الباك إند، بعد ضبط .env بمتغيرات R2 وMONGO_URI):
// node src/scripts/migrateLocalImagesToR2.js
// (اختياري --dry-run لعرض اللي رح ينعمل بس من غير تعديل فعلي)

require("dotenv").config();
const fs = require("fs/promises");
const path = require("path");
const connectDB = require("../config/db");
const cloudflareR2Service = require("../services/cloudflareR2.service");
const { Product, Establishment, Customer, MealPhoto, Promotion } = require("../models");

const DRY_RUN = process.argv.includes("--dry-run");
const UPLOADS_ROOT = path.join(__dirname, "..", "..", "uploads");

function isLocalUrl(url) {
  return typeof url === "string" && url.startsWith("/uploads/");
}

// بترفع صورة محلية واحدة على R2 وبترجع الرابط الجديد، أو null لو الملف
// مش موجود فعلياً على القرص (انمسح مسبقاً) أو R2 مش مضبوط
async function migrateOne(localUrl, folder) {
  const localPath = path.join(UPLOADS_ROOT, localUrl.replace(/^\/uploads\//, ""));
  try {
    await fs.access(localPath);
  } catch {
    console.warn(`  ⚠️  الملف مش موجود على القرص (انمسح مسبقاً على الأغلب): ${localUrl}`);
    return null;
  }

  if (DRY_RUN) {
    console.log(`  [dry-run] رح يترفع: ${localUrl}`);
    return null;
  }

  const newUrl = await cloudflareR2Service.uploadImage(localPath, folder);
  if (newUrl) console.log(`  ✅ ${localUrl} → ${newUrl}`);
  return newUrl;
}

async function migrateProducts() {
  const products = await Product.find({
    $or: [{ imageUrl: { $regex: "^/uploads/" } }, { imageUrls: { $regex: "^/uploads/" } }],
  });

  let migrated = 0;
  for (const product of products) {
    console.log(`منتج: ${product.name}`);
    let changed = false;

    if (isLocalUrl(product.imageUrl)) {
      const newUrl = await migrateOne(product.imageUrl, "lotality/products");
      if (newUrl) {
        product.imageUrl = newUrl;
        changed = true;
      }
    }

    if (Array.isArray(product.imageUrls) && product.imageUrls.length) {
      const newUrls = [];
      for (const url of product.imageUrls) {
        if (isLocalUrl(url)) {
          const newUrl = await migrateOne(url, "lotality/products");
          newUrls.push(newUrl || url);
          if (newUrl) changed = true;
        } else {
          newUrls.push(url);
        }
      }
      product.imageUrls = newUrls;
    }

    if (changed && !DRY_RUN) {
      await product.save();
      migrated += 1;
    }
  }
  console.log(`منتجات: ${migrated} تم تحديثها\n`);
}

async function migrateEstablishmentLogos() {
  const establishments = await Establishment.find({ logoUrl: { $regex: "^/uploads/" } });
  let migrated = 0;
  for (const est of establishments) {
    console.log(`منشأة: ${est.name}`);
    const newUrl = await migrateOne(est.logoUrl, "lotality/logos");
    if (newUrl && !DRY_RUN) {
      est.logoUrl = newUrl;
      await est.save();
      migrated += 1;
    }
  }
  console.log(`لوغوهات منشآت: ${migrated} تم تحديثها\n`);
}

async function migrateCustomerAvatars() {
  const customers = await Customer.find({ avatarUrl: { $regex: "^/uploads/" } });
  let migrated = 0;
  for (const customer of customers) {
    console.log(`عميل: ${customer.name || customer.phone}`);
    const newUrl = await migrateOne(customer.avatarUrl, "lotality/webchat");
    if (newUrl && !DRY_RUN) {
      customer.avatarUrl = newUrl;
      await customer.save();
      migrated += 1;
    }
  }
  console.log(`صور بروفايل عملاء: ${migrated} تم تحديثها\n`);
}

async function migrateMealPhotos() {
  const photos = await MealPhoto.find({ imageUrl: { $regex: "^/uploads/" } });
  let migrated = 0;
  for (const photo of photos) {
    const newUrl = await migrateOne(photo.imageUrl, "lotality/webchat");
    if (newUrl && !DRY_RUN) {
      photo.imageUrl = newUrl;
      await photo.save();
      migrated += 1;
    }
  }
  console.log(`صور وجبات: ${migrated} تم تحديثها\n`);
}

async function migratePromotions() {
  const promos = await Promotion.find({ imageUrl: { $regex: "^/uploads/" } });
  let migrated = 0;
  for (const promo of promos) {
    const newUrl = await migrateOne(promo.imageUrl, "lotality/promotions");
    if (newUrl && !DRY_RUN) {
      promo.imageUrl = newUrl;
      await promo.save();
      migrated += 1;
    }
  }
  console.log(`صور إعلانات: ${migrated} تم تحديثها\n`);
}

async function main() {
  if (!cloudflareR2Service.isConfigured()) {
    console.error("❌ متغيرات CLOUDFLARE_R2_* مش مضبوطة بـ.env - لازم تضبطها الأول.");
    process.exit(1);
  }

  await connectDB();
  console.log(DRY_RUN ? "🔍 وضع dry-run (بدون تعديل فعلي)\n" : "🚀 بدء الهجرة...\n");

  await migrateProducts();
  await migrateEstablishmentLogos();
  await migrateCustomerAvatars();
  await migrateMealPhotos();
  await migratePromotions();

  console.log("✅ خلصت الهجرة.");
  process.exit(0);
}

main().catch((err) => {
  console.error("فشلت الهجرة:", err);
  process.exit(1);
});