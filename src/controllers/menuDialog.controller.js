const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Establishment } = require("../models");
const { findOrCreateCustomer, findOrCreateProfile } = require("./customer.controller");

// GET /api/public/menu/:slug/dialog-config
// الفرونت بيجيب منه نص/إعدادات الديالوغ (اسم الهدية...) قبل ما يعرضه للعميل
const getDialogConfig = asyncHandler(async (req, res) => {
  const establishment = await Establishment.findOne({ slug: req.params.slug, isActive: true });
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  return ApiResponse(res, 200, {
    establishmentName: establishment.name,
    logoUrl: establishment.logoUrl,
    ...establishment.menuDialogConfig.toObject(),
  });
});

// POST /api/public/menu/:slug/lead
// بيانات العميل يلي بتنبعت من ديالوغ المنيو العام (اسم + رقم) مقابل دخوله بالسحب
const submitMenuDialogLead = asyncHandler(async (req, res) => {
  const { name, phone, email } = req.body;
  if (!name || !phone) throw new ApiError(400, "الاسم ورقم الهاتف مطلوبين");

  const establishment = await Establishment.findOne({ slug: req.params.slug, isActive: true });
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const customer = await findOrCreateCustomer({ name, phone, email });
  const profile = await findOrCreateProfile({
    customerId: customer._id,
    establishmentId: establishment._id,
    source: "menu_dialog",
  });

  return ApiResponse(res, 201, { customer, profile }, "تم تسجيل بياناتك، بالتوفيق بالسحب!");
});

module.exports = { getDialogConfig, submitMenuDialogLead };
