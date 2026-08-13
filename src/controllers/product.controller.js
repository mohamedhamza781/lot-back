const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Product, Category } = require("../models");

async function ensureCategoryBelongsToTenant(categoryId, establishmentId) {
  const category = await Category.findOne({ _id: categoryId, establishmentId });
  if (!category) throw new ApiError(400, "الفئة غير موجودة بهاي المنشأة");
}

// بتاخد imageUrls (لغاية ٣) من الطلب، وبترجع كمان imageUrl (أول صورة، أو
// null لو ما في ولا صورة) عشان يضل متزامن مع الحقل القديم للتوافق العكسي
function normalizeImages(body) {
  let imageUrls = Array.isArray(body.imageUrls) ? body.imageUrls.filter(Boolean).slice(0, 3) : undefined;
  // توافق عكسي: لو انبعت imageUrl لحاله بس (فرونت قديم أو نداء API مباشر)
  // بدون imageUrls، منعتبره أول صورة بمصفوفة من عنصر وحيد
  if (imageUrls === undefined && body.imageUrl !== undefined) {
    imageUrls = body.imageUrl ? [body.imageUrl] : [];
  }
  if (imageUrls === undefined) return undefined;
  return { imageUrls, imageUrl: imageUrls[0] || null };
}

// POST /api/products
const createProduct = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { categoryId, name, price, isNew, order, description } = req.body;

  if (!categoryId || !name || price === undefined) {
    throw new ApiError(400, "categoryId والاسم والسعر مطلوبين");
  }
  await ensureCategoryBelongsToTenant(categoryId, establishmentId);

  const images = normalizeImages(req.body) || { imageUrls: [], imageUrl: null };

  const product = await Product.create({
    establishmentId,
    categoryId,
    name,
    price,
    imageUrl: images.imageUrl,
    imageUrls: images.imageUrls,
    isNewItem: isNew,
    order,
    // description اختياري - لو ما انبعت أو جاي فاضي، بيضل null (شوف default بالموديل)
    description: description && description.trim() ? description.trim() : null,
  });

  return ApiResponse(res, 201, product, "تم إضافة الصنف");
});

// GET /api/products   (فلترة اختيارية: ?categoryId=)
const listProducts = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const filter = { establishmentId };
  if (req.query.categoryId) filter.categoryId = req.query.categoryId;

  const products = await Product.find(filter).sort({ order: 1 });
  return ApiResponse(res, 200, products);
});

// PATCH /api/products/:id
const updateProduct = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const allowedFields = ["categoryId", "name", "price", "order", "isActive", "description"];
  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }
  if (req.body.isNew !== undefined) updates.isNewItem = req.body.isNew;
  const images = normalizeImages(req.body);
  if (images) {
    updates.imageUrls = images.imageUrls;
    updates.imageUrl = images.imageUrl;
  }
  // description اختياري - نص فاضي بيترجم لـnull (بدل ما يتخزن "" ويعتبر
  // "موجود" بالغلط بأي فحص Boolean لاحقاً)
  if (updates.description !== undefined) {
    updates.description = updates.description && updates.description.trim() ? updates.description.trim() : null;
  }

  if (updates.categoryId) {
    await ensureCategoryBelongsToTenant(updates.categoryId, establishmentId);
  }

  const product = await Product.findOneAndUpdate({ _id: req.params.id, establishmentId }, updates, {
    new: true,
    runValidators: true,
  });
  if (!product) throw new ApiError(404, "الصنف غير موجود");

  return ApiResponse(res, 200, product, "تم تحديث الصنف");
});

// DELETE /api/products/:id
const deleteProduct = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const product = await Product.findOneAndDelete({ _id: req.params.id, establishmentId });
  if (!product) throw new ApiError(404, "الصنف غير موجود");
  return ApiResponse(res, 200, null, "تم حذف الصنف");
});

module.exports = { createProduct, listProducts, updateProduct, deleteProduct };