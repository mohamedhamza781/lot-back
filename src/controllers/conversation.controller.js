const mongoose = require("mongoose");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { WebChatMessage, Customer, BotVisit } = require("../models");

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
        Customer.findOne({ waId }).select("name phone avatarUrl"),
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
    Customer.findOne({ waId }).select("name phone avatarUrl"),
    isConversationEnded(waId),
  ]);

  return ApiResponse(res, 200, {
    waId,
    customer: customer ? { id: customer._id, name: customer.name, phone: customer.phone } : null,
    ended,
    messages: messages.map((m) => ({
      id: m._id,
      from: m.from,
      text: m.text,
      imageUrl: m.imageUrl,
      at: m.at,
    })),
  });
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

module.exports = { listConversations, getConversation, deleteConversation };