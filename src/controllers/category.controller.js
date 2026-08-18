const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Category, Product } = require("../models");
const { invalidateRoute } = require("../middleware/cache.middleware");

const CACHE_PREFIX = "categories";

// POST /api/categories
const createCategory = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { name, order } = req.body;
  if (!name) throw new ApiError(400, "اسم الفئة مطلوب");

  const category = await Category.create({ establishmentId, name, order });
  await invalidateRoute(CACHE_PREFIX, establishmentId);
  return ApiResponse(res, 201, category, "تم إضافة الفئة");
});

// GET /api/categories
const listCategories = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const categories = await Category.find({ establishmentId }).sort({ order: 1 });
  return ApiResponse(res, 200, categories);
});

// PATCH /api/categories/:id
const updateCategory = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const allowedFields = ["name", "order", "isActive"];
  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }

  const category = await Category.findOneAndUpdate({ _id: req.params.id, establishmentId }, updates, {
    new: true,
    runValidators: true,
  });
  if (!category) throw new ApiError(404, "الفئة غير موجودة");

  await invalidateRoute(CACHE_PREFIX, establishmentId);
  await invalidateRoute("products", establishmentId); // اسم الفئة ممكن يظهر ضمن ردود المنتجات
  return ApiResponse(res, 200, category, "تم تحديث الفئة");
});

// DELETE /api/categories/:id  (بيرفض الحذف إذا في أصناف مرتبطة فيها، تجنّب حذف عرضي)
const deleteCategory = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const productsCount = await Product.countDocuments({ categoryId: req.params.id, establishmentId });
  if (productsCount > 0) {
    throw new ApiError(400, "في أصناف مرتبطة بهاي الفئة، احذفها أو انقلها الأول");
  }

  const category = await Category.findOneAndDelete({ _id: req.params.id, establishmentId });
  if (!category) throw new ApiError(404, "الفئة غير موجودة");

  await invalidateRoute(CACHE_PREFIX, establishmentId);
  return ApiResponse(res, 200, null, "تم حذف الفئة");
});

module.exports = { createCategory, listCategories, updateCategory, deleteCategory };