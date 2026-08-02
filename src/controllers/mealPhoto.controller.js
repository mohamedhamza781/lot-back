const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const { MealPhoto } = require("../models");

// GET /api/meal-photos   (سجل صور الوجبات المرسلة عبر بوت الواتساب - عرض بس،
// النقاط بتتحسب وتنضاف تلقائياً وقت الاستلام، ما في مراجعة يدوية زي الفواتير سابقاً)
const listMealPhotos = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;

  const filter = {};
  if (establishmentId) filter.establishmentId = establishmentId;

  const photos = await MealPhoto.find(filter).populate("customerId", "name phone").sort({ createdAt: -1 });

  return ApiResponse(res, 200, photos);
});

module.exports = { listMealPhotos };