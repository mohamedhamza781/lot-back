const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const { Feedback } = require("../models");

// GET /api/feedback   (سجل تقييمات/ملاحظات العملاء المرسلة عبر بوت الواتساب)
const listFeedback = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;

  const filter = {};
  if (establishmentId) filter.establishmentId = establishmentId;

  const feedback = await Feedback.find(filter).populate("customerId", "name phone").sort({ createdAt: -1 });

  return ApiResponse(res, 200, feedback);
});

module.exports = { listFeedback };
