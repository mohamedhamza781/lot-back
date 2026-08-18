const crypto = require("crypto");
const QRCode = require("qrcode");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { ReferralCode, Customer, Establishment } = require("../models");
const { getPrimaryClientOrigin } = require("../utils/clientOrigin");

// كود قصير (٦ محارف، أرقام وحروف كبيرة) - بنتأكد إنه فريد على مستوى المنصة
// كلها (شوف unique index بالموديل)
function generateShortCode() {
  return crypto.randomBytes(4).toString("hex").toUpperCase().slice(0, 6);
}

async function generateUniqueCode() {
  let code;
  let exists = true;
  let attempts = 0;
  while (exists) {
    code = generateShortCode();
    // eslint-disable-next-line no-await-in-loop
    exists = await ReferralCode.exists({ code });
    attempts += 1;
    if (attempts > 20) throw new ApiError(500, "تعذّر توليد كود فريد، حاول مرة تانية");
  }
  return code;
}

// بيبني رابط شات الويب جاهز مع "src=qr" (نفس آلية getQrCode بـwebChat.controller.js -
// هاي الإحالة أصلاً بتتحط كـQR يمسحه الناس، مش رابط بيتبعت مباشرة، فشرط
// "لازم يجي من مسح QR" (isValidQrVisit) متحقق طبيعياً) + "ref=code" عشان
// نعرف مين دخل عن طريق هاد الكود بالضبط (شوف extractReferralParams
// بـwhatsapp.service.js لكيفية قراءتها والربط بالعميل المُحيل)
function buildWebChatLink(establishment, code) {
  const frontendOrigin = getPrimaryClientOrigin();
  return `${frontendOrigin}/chat/${establishment.slug}?src=qr&ref=${encodeURIComponent(code)}`;
}

// بيرجع الرابط + صورة QR (data URL جاهزة تتعرض مباشرة بـ<img>) سوا
async function buildLinkAndQr(establishment, code) {
  const webChatLink = buildWebChatLink(establishment, code);
  const qrDataUrl = await QRCode.toDataURL(webChatLink);
  return { webChatLink, qrDataUrl };
}

// POST /api/referrals/celebrity   { label }   (establishment_admin)
const createCelebrityCode = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { label } = req.body;
  if (!label || !label.trim()) throw new ApiError(400, "اسم/وصف الحملة مطلوب (مثلاً اسم المشهور)");

  const establishment = await Establishment.findById(establishmentId);
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  const code = await generateUniqueCode();
  const referral = await ReferralCode.create({
    establishmentId,
    code,
    type: "celebrity",
    label: label.trim(),
  });

  const { webChatLink, qrDataUrl } = await buildLinkAndQr(establishment, code);
  return ApiResponse(res, 201, { ...referral.toObject(), webChatLink, qrDataUrl }, "تم إنشاء كود إحالة جديد");
});

// GET /api/referrals/celebrity   (establishment_admin)
const listCelebrityCodes = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const establishment = await Establishment.findById(establishmentId);
  const codes = await ReferralCode.find({ establishmentId, type: "celebrity" }).sort({ createdAt: -1 });

  const withLinks = await Promise.all(
    codes.map(async (c) => {
      const { webChatLink, qrDataUrl } = await buildLinkAndQr(establishment, c.code);
      return { ...c.toObject(), webChatLink, qrDataUrl };
    })
  );
  return ApiResponse(res, 200, withLinks);
});

// PATCH /api/referrals/celebrity/:id/toggle   (تفعيل/تعطيل كود مشاهير)
const toggleCelebrityCode = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const referral = await ReferralCode.findOne({ _id: req.params.id, establishmentId, type: "celebrity" });
  if (!referral) throw new ApiError(404, "الكود غير موجود");

  referral.isActive = !referral.isActive;
  await referral.save();
  return ApiResponse(res, 200, referral, referral.isActive ? "تم تفعيل الكود" : "تم تعطيل الكود");
});

// GET /api/referrals/customer/:customerId   (establishment_admin - يفيد لعرض
// رابط/QR إحالة عميل معيّن، بينولّد أول مرة تلقائياً لو مش موجود)
const getOrCreateCustomerCode = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId } = req.params;

  const [customer, establishment] = await Promise.all([
    Customer.findById(customerId),
    Establishment.findById(establishmentId),
  ]);
  if (!customer) throw new ApiError(404, "العميل غير موجود");
  if (!establishment) throw new ApiError(404, "المنشأة غير موجودة");

  let referral = await ReferralCode.findOne({ establishmentId, referrerCustomerId: customerId, type: "customer" });
  if (!referral) {
    const code = await generateUniqueCode();
    referral = await ReferralCode.create({ establishmentId, code, type: "customer", referrerCustomerId: customerId });
  }

  // buildLinkAndQr هلق بترجّع { webChatLink, qrDataUrl } (بعد التعديل فوق) -
  // الـspread هون بيشتغل تلقائياً صح بدون تغيير إضافي
  return ApiResponse(res, 200, { ...referral.toObject(), ...(await buildLinkAndQr(establishment, referral.code)) });
});

module.exports = {
  createCelebrityCode,
  listCelebrityCodes,
  toggleCelebrityCode,
  getOrCreateCustomerCode,
};