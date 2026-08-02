const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { Notification } = require("../models");

// GET /api/notifications   (تنبيهات المنشأة الحالية - مثل العملاء المهددين
// بالفقد - الأحدث أولاً. ?unreadOnly=true لعرض غير المقروء بس)
const listNotifications = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  if (!establishmentId) throw new ApiError(400, "establishmentId مطلوب");

  const filter = { businessId: establishmentId };
  if (req.query.unreadOnly === "true") filter.isRead = false;

  const [notifications, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(50),
    Notification.countDocuments({ businessId: establishmentId, isRead: false }),
  ]);

  return ApiResponse(res, 200, { notifications, unreadCount });
});

// PATCH /api/notifications/:id/read
const markAsRead = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.id, businessId: establishmentId },
    { $set: { isRead: true } },
    { new: true }
  );
  if (!notification) throw new ApiError(404, "الإشعار غير موجود");
  return ApiResponse(res, 200, notification, "تم تعليم الإشعار كمقروء");
});

// PATCH /api/notifications/read-all
const markAllAsRead = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  await Notification.updateMany({ businessId: establishmentId, isRead: false }, { $set: { isRead: true } });
  return ApiResponse(res, 200, null, "تم تعليم كل الإشعارات كمقروءة");
});

module.exports = { listNotifications, markAsRead, markAllAsRead };