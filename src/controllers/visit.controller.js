const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { BotVisit, WebChatMessage, Message } = require("../models");

// لو الزيارة لسا "active" بالداتابيز بس آخر رسالة إلها أقدم من هالمدة (أو ما
// في رسائل أصلاً بعد وقت البداية)، منعتبرها "معلقة" بالواجهة - يعني العميل
// بلّش تفاعل مع البوت وسابه بالنص من غير ما يخلّص (ولا رجع يكمل). هاد حساب
// مشتق وقت القراءة بس (ما بنعدّل حالة BotVisit الحقيقية بالداتابيز) عشان ما
// نكسر أي منطق تاني بالسيرفس بيعتمد على status: "active" (تكملة رحلة البوت).
const PENDING_AFTER_MINUTES = 20;

function isWebChatId(waId) {
  return typeof waId === "string" && waId.endsWith("@webchat");
}

// بيحسب عدد رسائل الزيارة (بين وقت بدايتها ونهايتها/الآن) - من WebChatMessage
// لو شات ويب، أو من Message (واتساب الحقيقي) حسب العميل والمنشأة لو غير هيك
async function countVisitMessages(visit) {
  const from = visit.startedAt;
  const to = visit.endedAt || new Date();

  if (isWebChatId(visit.waId)) {
    return WebChatMessage.countDocuments({
      waId: visit.waId,
      at: { $gte: from, $lte: to },
    });
  }

  return Message.countDocuments({
    businessId: visit.establishmentId,
    customerId: visit.customerId,
    createdAt: { $gte: from, $lte: to },
  });
}

// بيرجع آخر وقت نشاط فعلي بالزيارة (آخر رسالة) - لو ما في رسائل، بيرجع وقت
// البداية نفسه (يعني ما صار أي تفاعل بعد ما بلّشت الزيارة)
async function lastActivityAt(visit) {
  if (isWebChatId(visit.waId)) {
    const last = await WebChatMessage.findOne({ waId: visit.waId, at: { $gte: visit.startedAt } })
      .sort({ at: -1 })
      .select("at");
    return last?.at || visit.startedAt;
  }
  const last = await Message.findOne({
    businessId: visit.establishmentId,
    customerId: visit.customerId,
    createdAt: { $gte: visit.startedAt },
  })
    .sort({ createdAt: -1 })
    .select("createdAt");
  return last?.createdAt || visit.startedAt;
}

async function computeEffectiveStatus(visit) {
  if (visit.status === "completed") return "completed";
  const last = await lastActivityAt(visit);
  const idleMinutes = (Date.now() - new Date(last).getTime()) / 60000;
  return idleMinutes >= PENDING_AFTER_MINUTES ? "pending" : "active";
}

// GET /api/visits?status=active|completed|pending&channel=whatsapp|webchat&search=...
// قائمة كل الزيارات (عبر البوت - واتساب أو شات الويب) ضمن المنشأة الحالية،
// مع الحالة الفعلية، المدة، وعدد الرسائل لكل زيارة
const listVisits = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const { status, channel, search } = req.query;

  const query = { establishmentId };
  const visits = await BotVisit.find(query)
    .populate("customerId", "name phone")
    .sort({ startedAt: -1 })
    .limit(500);

  let rows = await Promise.all(
    visits.map(async (v) => {
      const [messageCount, effectiveStatus] = await Promise.all([countVisitMessages(v), computeEffectiveStatus(v)]);
      const endedAt = v.endedAt || (effectiveStatus === "completed" ? v.updatedAt : null);
      const durationSec = Math.max(0, Math.round(((endedAt ? new Date(endedAt) : new Date()) - v.startedAt) / 1000));

      return {
        id: v._id,
        customer: v.customerId ? { id: v.customerId._id, name: v.customerId.name, phone: v.customerId.phone } : null,
        waId: v.waId,
        channel: isWebChatId(v.waId) ? "webchat" : "whatsapp",
        status: effectiveStatus,
        startedAt: v.startedAt,
        endedAt: v.endedAt || null,
        durationSec,
        messageCount,
        pointsEarned: (v.signupPoints || 0) + (v.visitPoints || 0) + (v.mealPhotoPoints || 0) + (v.ratingPoints || 0),
      };
    })
  );

  if (status && ["active", "completed", "pending"].includes(status)) {
    rows = rows.filter((r) => r.status === status);
  }
  if (channel && ["whatsapp", "webchat"].includes(channel)) {
    rows = rows.filter((r) => r.channel === channel);
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        (r.customer?.name || "").toLowerCase().includes(q) ||
        (r.customer?.phone || "").toLowerCase().includes(q) ||
        (r.waId || "").toLowerCase().includes(q)
    );
  }

  return ApiResponse(res, 200, rows);
});

module.exports = { listVisits };