const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Reward } = require("../models");

// POST /api/rewards
const createReward = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { name, description, pointsCost } = req.body;
  if (!name || !pointsCost) throw new ApiError(400, "اسم الجائزة وعدد النقاط مطلوبين");

  const reward = await Reward.create({ establishmentId, name, description, pointsCost });
  return ApiResponse(res, 201, reward, "تم إضافة الجائزة");
});

// GET /api/rewards
const listRewards = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const rewards = await Reward.find({ establishmentId }).sort({ pointsCost: 1 });
  return ApiResponse(res, 200, rewards);
});

// PATCH /api/rewards/:id
const updateReward = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const allowedFields = ["name", "description", "pointsCost", "isActive"];
  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }

  const reward = await Reward.findOneAndUpdate({ _id: req.params.id, establishmentId }, updates, {
    new: true,
    runValidators: true,
  });
  if (!reward) throw new ApiError(404, "الجائزة غير موجودة");

  return ApiResponse(res, 200, reward, "تم تحديث الجائزة");
});

// DELETE /api/rewards/:id
const deleteReward = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const reward = await Reward.findOneAndDelete({ _id: req.params.id, establishmentId });
  if (!reward) throw new ApiError(404, "الجائزة غير موجودة");
  return ApiResponse(res, 200, null, "تم حذف الجائزة");
});

module.exports = { createReward, listRewards, updateReward, deleteReward };
