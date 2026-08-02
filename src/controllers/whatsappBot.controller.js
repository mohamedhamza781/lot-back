const QRCode = require("qrcode");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Establishment } = require("../models");
const whatsappService = require("../services/whatsapp.service");

// GET /api/whatsapp-bot/status   (super_admin بس - حالة الاتصال المشترك، أو
// حالة اتصال منشأة معينة لو establishmentId ممرّر بالـ query)
const getBotStatus = asyncHandler(async (req, res) => {
  const { establishmentId } = req.query;
  return ApiResponse(res, 200, whatsappService.getStatus(establishmentId));
});

// POST /api/whatsapp-bot/logout   (super_admin بس - يفصل جلسة الاتصال المشترك)
const logoutBot = asyncHandler(async (req, res) => {
  await whatsappService.logout();
  return ApiResponse(res, 200, null, "تم تسجيل خروج بوت الواتساب");
});

// GET /api/whatsapp-bot/mode   (الوضع الحالي: shared / per_establishment)
const getMode = asyncHandler(async (req, res) => {
  return ApiResponse(res, 200, { mode: whatsappService.getMode() });
});

// POST /api/whatsapp-bot/mode   { mode }   (super_admin بس)
const setMode = asyncHandler(async (req, res) => {
  const { mode } = req.body;
  if (!["shared", "per_establishment"].includes(mode)) {
    throw new ApiError(400, "وضع غير صحيح - لازم يكون shared أو per_establishment");
  }
  const settings = await whatsappService.switchMode(mode);
  return ApiResponse(res, 200, { mode: settings.whatsappMode }, "تم تغيير الوضع");
});

// GET /api/whatsapp-bot/establishments   (super_admin بس - قائمة كل المنشآت
// مع حالة اتصال رقمها الخاص، لصفحة الإدارة)
const listEstablishmentConnections = asyncHandler(async (req, res) => {
  const list = await whatsappService.getAllEstablishmentConnections();
  return ApiResponse(res, 200, list);
});

// POST /api/whatsapp-bot/establishments/:id/connect   (super_admin بس - يبدأ
// اتصال جديد لهاي المنشأة، وبعدها لازم تفحص الحالة لتشوف QR)
const connectEstablishmentBot = asyncHandler(async (req, res) => {
  const establishment = await Establishment.findById(req.params.id);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  await whatsappService.connectEstablishment(req.params.id);
  return ApiResponse(res, 200, null, "جاري الاتصال - افحص الحالة بعد كذا ثانية");
});

// POST /api/whatsapp-bot/establishments/:id/disconnect   (super_admin بس)
const disconnectEstablishmentBot = asyncHandler(async (req, res) => {
  await whatsappService.disconnectEstablishment(req.params.id);
  return ApiResponse(res, 200, null, "تم فصل رقم المنشأة");
});

// GET /api/whatsapp-bot/join/:establishmentId
// بيرجع رابط wa.me الجاهز + صورة QR (data URL) يلي المنشأة بتحطه بالطاولات/الفواتير
const getJoinInfo = asyncHandler(async (req, res) => {
  const establishment = await Establishment.findById(req.params.establishmentId);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  // establishment_admin ما إله يشوف إلا منشأته
  if (!req.isSuperAdmin && req.tenantId !== establishment._id.toString()) {
    throw new ApiError(403, "ما عندك صلاحية تشوف هاد");
  }

  const mode = whatsappService.getMode();
  let botNumber;

  if (mode === "per_establishment") {
    botNumber = establishment.ownWhatsApp?.phoneNumber;
    if (!botNumber) {
      throw new ApiError(400, "هاي المنشأة لسا ما ربطت رقم واتساب خاص فيها - اطلب من سوبر أدمن يربطه أول");
    }
  } else {
    botNumber = process.env.WHATSAPP_BOT_NUMBER;
    if (!botNumber) throw new ApiError(500, "رقم بوت الواتساب غير مضبوط بإعدادات السيرفر (WHATSAPP_BOT_NUMBER)");
  }

  const prefilledText = `أهلاً بكم في مجتمع مطعم ${establishment.name} للإنضمام\n لمجتمع ${establishment.name} ، أرسل الرســـالة 😉✨`;
  const waLink = `https://wa.me/${botNumber}?text=${encodeURIComponent(prefilledText)}`;
  const qrDataUrl = await QRCode.toDataURL(waLink);

  const connStatus = whatsappService.getStatus(establishment._id.toString());
  return ApiResponse(res, 200, {
    waLink,
    qrDataUrl,
    establishmentName: establishment.name,
    botConnected: connStatus.status === "connected",
    mode,
  });
});

module.exports = {
  getBotStatus,
  logoutBot,
  getMode,
  setMode,
  listEstablishmentConnections,
  connectEstablishmentBot,
  disconnectEstablishmentBot,
  getJoinInfo,
};