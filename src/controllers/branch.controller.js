const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Branch } = require("../models");
const { invalidateRoute } = require("../middleware/cache.middleware");

const CACHE_PREFIX = "branches";

// POST /api/branches
const createBranch = asyncHandler(async (req, res) => {
  const businessId = req.tenantId;
  if (!businessId) throw new ApiError(400, "establishmentId مطلوب");

  const { name, city, address, whatsappNumber, whatsappPhoneNumberId, latitude, longitude } = req.body;
  if (!name || !name.trim()) throw new ApiError(400, "اسم الفرع مطلوب");

  const branch = await Branch.create({
    businessId,
    name: name.trim(),
    city,
    address,
    whatsappNumber: whatsappNumber || null,
    whatsappPhoneNumberId: whatsappPhoneNumberId || null,
    latitude: latitude === undefined || latitude === null || latitude === "" ? null : Number(latitude),
    longitude: longitude === undefined || longitude === null || longitude === "" ? null : Number(longitude),
  });

  await invalidateRoute(CACHE_PREFIX, businessId);
  return ApiResponse(res, 201, branch, "تم إضافة الفرع");
});

// GET /api/branches
const listBranches = asyncHandler(async (req, res) => {
  const businessId = req.tenantId;
  if (!businessId) throw new ApiError(400, "establishmentId مطلوب");

  const branches = await Branch.find({ businessId }).sort({ createdAt: -1 });
  return ApiResponse(res, 200, branches);
});

// PATCH /api/branches/:id
const updateBranch = asyncHandler(async (req, res) => {
  const businessId = req.tenantId;
  if (!businessId) throw new ApiError(400, "establishmentId مطلوب");

  const allowedFields = ["name", "city", "address", "whatsappNumber", "whatsappPhoneNumberId", "isActive", "latitude", "longitude"];
  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }
  if (updates.latitude === "") updates.latitude = null;
  if (updates.longitude === "") updates.longitude = null;
  if (updates.latitude != null) updates.latitude = Number(updates.latitude);
  if (updates.longitude != null) updates.longitude = Number(updates.longitude);
  if (updates.name !== undefined && !updates.name.trim()) throw new ApiError(400, "اسم الفرع ما ينفعش يكون فاضي");

  const branch = await Branch.findOneAndUpdate({ _id: req.params.id, businessId }, updates, {
    new: true,
    runValidators: true,
  });
  if (!branch) throw new ApiError(404, "الفرع غير موجود");

  await invalidateRoute(CACHE_PREFIX, businessId);
  return ApiResponse(res, 200, branch, "تم تحديث الفرع");
});

// DELETE /api/branches/:id
const deleteBranch = asyncHandler(async (req, res) => {
  const businessId = req.tenantId;
  if (!businessId) throw new ApiError(400, "establishmentId مطلوب");

  const branch = await Branch.findOneAndDelete({ _id: req.params.id, businessId });
  if (!branch) throw new ApiError(404, "الفرع غير موجود");

  await invalidateRoute(CACHE_PREFIX, businessId);
  return ApiResponse(res, 200, null, "تم حذف الفرع");
});

module.exports = { createBranch, listBranches, updateBranch, deleteBranch };