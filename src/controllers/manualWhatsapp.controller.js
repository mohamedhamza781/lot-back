const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Establishment } = require("../models");
const manualWhatsappService = require("../services/manualWhatsapp.service");

// GET /api/manual-whatsapp/status?establishmentId=
const getStatus = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId || req.query.establishmentId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");
  return ApiResponse(res, 200, manualWhatsappService.getStatus(establishmentId));
});

// POST /api/manual-whatsapp/connect   { establishmentId }
const connect = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId || req.body.establishmentId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const establishment = await Establishment.findById(establishmentId);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  await manualWhatsappService.connectEstablishment(establishmentId);
  return ApiResponse(res, 200, null, "جاري الاتصال - افحص الحالة بعد كذا ثانية عشان تشوف QR");
});

// POST /api/manual-whatsapp/disconnect   { establishmentId }
const disconnect = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId || req.body.establishmentId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  await manualWhatsappService.disconnectEstablishment(establishmentId);
  return ApiResponse(res, 200, null, "تم فصل رقم التواصل اليدوي");
});

module.exports = { getStatus, connect, disconnect };