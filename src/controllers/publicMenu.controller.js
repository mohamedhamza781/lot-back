const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Establishment, Category, Product, Promotion } = require("../models");
const cacheService = require("../services/cache.service");

// المنيو العام endpoint كتير الطلب (كل فتحة لصفحة المنيو أو تبويب "المنيو"
// بشات الويب بتناديه) وبيتغيّر نادراً نسبياً (بس لما صاحب المنشأة يعدّل
// منتج/فئة/شعار...) - فرشح ممتاز لـcache قصير المدة (30 ثانية). لو Redis
// مش مضبوط (REDIS_URL)، cacheService بترجع cache miss دايماً بهدوء
// والـendpoint بيشتغل عادي بدون تسريع - ما بينكسر أي شي.
const MENU_CACHE_TTL_SECONDS = 30;

// GET /api/public/menu/:slug
// بيرجع كل بيانات المطعم + الفئات وتحتها الأصناف، جاهزة لعرضها بواجهة المنيو العامة
const getPublicMenu = asyncHandler(async (req, res) => {
  const cacheKey = `menu:${req.params.slug}`;
  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse(res, 200, cached);
  }

  const establishment = await Establishment.findOne({ slug: req.params.slug, isActive: true });
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const categories = await Category.find({ establishmentId: establishment._id, isActive: true }).sort({
    order: 1,
  });

  const products = await Product.find({ establishmentId: establishment._id, isActive: true }).sort({
    order: 1,
  });

  const productsByCategory = {};
  for (const product of products) {
    const key = product.categoryId.toString();
    if (!productsByCategory[key]) productsByCategory[key] = [];
    // توافق عكسي: أصناف قديمة رفع إلها صورة واحدة بس قبل ميزة الـ٣ صور
    // (imageUrls فاضية بالداتابيز) - منستخدم imageUrl القديم كأول/وحيد
    // عنصر بالمصفوفة عشان ديالوغ المعرض يضل شغال إلها بدون أي migration
    const imageUrls = product.imageUrls?.length ? product.imageUrls : product.imageUrl ? [product.imageUrl] : [];
    productsByCategory[key].push({
      id: product._id,
      name: product.name,
      price: product.price,
      imageUrl: product.imageUrl,
      imageUrls,
      isNew: product.isNewItem,
      description: product.description || null,
    });
  }

  const menu = categories.map((cat) => ({
    id: cat._id,
    name: cat.name,
    items: productsByCategory[cat._id.toString()] || [],
  }));

  // إعلانات/عروض المنشأة الفعّالة هلق بس (مفعّلة + جوا مدة سريانها لو محددة)،
  // مرتبة حسب الترتيب اللي حدده صاحب المنشأة بالداشبورد
  const now = new Date();
  const promotionDocs = await Promotion.find({
    establishmentId: establishment._id,
    isActive: true,
    $and: [
      { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
      { $or: [{ endDate: null }, { endDate: { $gte: now } }] },
    ],
  }).sort({ order: 1, createdAt: -1 });

  const promotions = promotionDocs.map((p) => ({
    id: p._id,
    title: p.title,
    description: p.description,
    badgeText: p.badgeText,
    imageUrl: p.imageUrl,
    linkUrl: p.linkUrl,
  }));

  const responseData = {
    establishment: {
      id: establishment._id,
      name: establishment.name,
      logoUrl: establishment.logoUrl,
      menuPrimaryColor: establishment.menuPrimaryColor,
      adBannerUrl: establishment.adBannerUrl,
      footerConfig: establishment.footerConfig,
      city: establishment.city,
      address: establishment.address,
    },
    menu,
    promotions,
  };

  await cacheService.set(cacheKey, responseData, MENU_CACHE_TTL_SECONDS);

  return ApiResponse(res, 200, responseData);
});

module.exports = { getPublicMenu };