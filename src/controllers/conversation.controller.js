const mongoose = require("mongoose");
const fs = require("fs/promises");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { WebChatMessage, Customer, BotVisit, Establishment } = require("../models");
const cloudflareR2Service = require("../services/cloudflareR2.service");

// نفس منطق resolveUploadedImageUrl بـwebChat.controller.js: برفع الصورة
// المحلية (بعد ما multer حفظها وimageOptimize ضغطها) على Cloudflare R2 لو
// مضبوط، وبيرجع الرابط النهائي - غير هيك بيرجع المسار المحلي زي ما هو
async function resolveUploadedImageUrl(file, localUrlPath) {
  if (cloudflareR2Service.isConfigured()) {
    try {
      const cloudUrl = await cloudflareR2Service.uploadImage(file.path, "lotality/webchat");
      fs.unlink(file.path).catch(() => {});
      return cloudUrl;
    } catch (err) {
      console.error("conversation.controller: فشل الرفع على Cloudflare R2، رح نستخدم التخزين المحلي:", err.message);
    }
  }
  return localUrlPath;
}

// "المحادثة" هون = كل رسائل شات الويب المتبادلة مع نفس waId (شوف
// WebChatMessage.js) - هاي المحادثات الوحيدة المخزّنة بالكامل عندنا (رسائل
// واتساب الحقيقي موجودة أصلاً بتطبيق واتساب نفسه عند العميل والمنشأة)

// بيحدد إذا المحادثة "منتهية" أم لا: بناءً على آخر BotVisit لنفس waId - لو
// آخر زيارة حالتها completed، أو ما في زيارة نشطة حالياً، بنعتبرها منتهية
async function isConversationEnded(waId) {
  const latestVisit = await BotVisit.findOne({ waId }).sort({ createdAt: -1 }).select("status");
  if (!latestVisit) return true;
  return latestVisit.status === "completed";
}

// GET /api/conversations?search=...
// قائمة كل محادثات شات الويب ضمن المنشأة الحالية - عميل/آخر رسالة/عدد
// الرسائل/هل انتهت أم لا
const listConversations = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const grouped = await WebChatMessage.aggregate([
    { $match: { establishmentId: new mongoose.Types.ObjectId(establishmentId) } },
    { $sort: { at: 1 } },
    {
      $group: {
        _id: "$waId",
        messageCount: { $sum: 1 },
        firstMessageAt: { $min: "$at" },
        lastMessageAt: { $max: "$at" },
        lastMessageText: { $last: "$text" },
        lastMessageFrom: { $last: "$from" },
        lastImageUrl: { $last: "$imageUrl" },
      },
    },
    { $sort: { lastMessageAt: -1 } },
  ]);

  let rows = await Promise.all(
    grouped.map(async (g) => {
      const waId = g._id;
      const [customer, ended] = await Promise.all([
        Customer.findOne({ waId }).select("name phone avatarUrl adminChatOverride"),
        isConversationEnded(waId),
      ]);

      return {
        waId,
        customer: customer ? { id: customer._id, name: customer.name, phone: customer.phone } : null,
        messageCount: g.messageCount,
        firstMessageAt: g.firstMessageAt,
        lastMessageAt: g.lastMessageAt,
        lastMessagePreview: g.lastMessageText || (g.lastImageUrl ? "📷 صورة" : ""),
        lastMessageFrom: g.lastMessageFrom,
        ended,
        adminChatOverride: Boolean(customer?.adminChatOverride),
      };
    })
  );

  const search = (req.query.search || "").trim().toLowerCase();
  if (search) {
    rows = rows.filter(
      (r) =>
        (r.customer?.name || "").toLowerCase().includes(search) ||
        (r.customer?.phone || "").toLowerCase().includes(search) ||
        (r.waId || "").toLowerCase().includes(search) ||
        (r.lastMessagePreview || "").toLowerCase().includes(search)
    );
  }

  return ApiResponse(res, 200, rows);
});

// GET /api/conversations/:waId   (فتح المحادثة - كل رسائلها بالترتيب)
const getConversation = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const { waId } = req.params;
  const messages = await WebChatMessage.find({ waId, establishmentId }).sort({ at: 1 });
  if (messages.length === 0) throw new ApiError(404, "المحادثة غير موجودة");

  const [customer, ended] = await Promise.all([
    Customer.findOne({ waId }).select("name phone avatarUrl adminChatOverride"),
    isConversationEnded(waId),
  ]);

  return ApiResponse(res, 200, {
    waId,
    customer: customer ? { id: customer._id, name: customer.name, phone: customer.phone } : null,
    ended,
    // 🆕 [فتح المحادثة يدوياً] هل صاحب المنشأة فاتح المحادثة يدوياً حالياً
    // (شوف toggleChatOverride تحت) - عشان الداشبورد يعرض زر "قفل" بدل "افتح"
    adminChatOverride: Boolean(customer?.adminChatOverride),
    messages: messages.map((m) => ({
      id: m._id,
      from: m.from,
      text: m.text,
      imageUrl: m.imageUrl,
      at: m.at,
    })),
  });
});

// POST /api/conversations/:waId/message   (form-data: text اختياري + image اختياري)
// بترسل رسالة يدوية (نص و/أو صورة) من صاحب المنشأة مباشرة لعميل شات الويب
// من صفحة "المحادثات" - نفس فكرة sendWebChatMessage بـcustomer.controller.js
// بس هون بنعرف العميل مباشرة عبر waId (مش customerId)، وبتدعم إرفاق صورة
const sendMessage = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const { waId } = req.params;
  const webChatService = require("../services/webChat.service");

  if (!webChatService.isValidWebChatId(waId)) {
    throw new ApiError(400, "ما فينا نبعت رسالة شات ويب لهاد العميل");
  }

  const text = (req.body.text || "").trim();
  if (!text && !req.file) throw new ApiError(400, "لازم نص أو صورة على الأقل");

  const imageUrl = req.file ? await resolveUploadedImageUrl(req.file, `/uploads/meal-photos/${req.file.filename}`) : null;

  const establishment = await Establishment.findById(establishmentId).select("name");

  await webChatService.sendAdminMessage({
    waId,
    establishmentId,
    text,
    imageUrl,
    establishmentName: establishment?.name,
  });

  return ApiResponse(res, 200, { imageUrl }, "تم إرسال الرسالة");
});

// POST /api/conversations/:waId/chat-override   (body: { open: true/false })
// بتفتح/تسكر صندوق الكتابة عند العميل يدوياً حتى لو محادثته أصلاً مقفولة
// (زيارته خلصت) - عشان صاحب المنشأة يقدر يبعت سؤال يدوي (sendMessage فوق)
// ويسمح للعميل يرد عليه، بدون ما يحتاج يمسح QR أو يفعّل رحلة بوت جديدة.
const toggleChatOverride = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const { waId } = req.params;
  const webChatService = require("../services/webChat.service");

  if (!webChatService.isValidWebChatId(waId)) {
    throw new ApiError(400, "هاد العميل مش عنده حساب شات ويب");
  }

  const open = Boolean(req.body.open);
  const result = await webChatService.setManualChatOverride({ waId, open });

  return ApiResponse(res, 200, result, open ? "تم فتح المحادثة" : "تم قفل المحادثة");
});

// POST /api/conversations/:waId/manual-visit
// 🆕 [مسح QR يدوي] بديل لصاحب المنشأة لما عميل معيّن ما قدر يمسح QR جوا
// الشات بنفسه (مثلاً فقد chatId المحلي وانحظرت زيارته الجديدة) - بترجّع
// له "زر امسح QR الآن" فوراً عند عميله. لا بتضيف نقاط ولا بتحسب زيارة
// فورية - النقاط بتنحسب طبيعي بس لما هو فعلياً يمسح QR جوا الشات بنفسه
// بعدها. شوف forceQrRescanAvailable بـwebChat.service.js للتفاصيل
const manualVisit = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const { waId } = req.params;
  const webChatService = require("../services/webChat.service");

  try {
    const result = await webChatService.forceQrRescanAvailable({ waId, establishmentId });
    return ApiResponse(res, 200, result, "ظهر زر \"امسح QR الآن\" عند العميل");
  } catch (err) {
    throw new ApiError(400, err.message || "تعذّر تفعيل مسح QR لهاد العميل");
  }
});

// DELETE /api/conversations/:waId   (بيحذف كل سجل رسائل المحادثة - ما بيمس حساب العميل ولا نقاطه)
const deleteConversation = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const { waId } = req.params;
  const result = await WebChatMessage.deleteMany({ waId, establishmentId });
  if (result.deletedCount === 0) throw new ApiError(404, "المحادثة غير موجودة");

  return ApiResponse(res, 200, null, "تم حذف المحادثة");
});

module.exports = { listConversations, getConversation, sendMessage, toggleChatOverride, manualVisit, deleteConversation };