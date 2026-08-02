const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { OrderEntry, CustomerProfile } = require("../models");

// POST /api/order-entries   { customerId, amount, orderedAt?, notes? }
const createOrderEntry = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId, amount, orderedAt, notes } = req.body;

  if (!customerId) throw new ApiError(400, "customerId مطلوب");
  if (!amount || amount <= 0) throw new ApiError(400, "المبلغ لازم يكون رقم صحيح أكبر من صفر");

  const profile = await CustomerProfile.findOne({ customerId, establishmentId });
  if (!profile) throw new ApiError(404, "العميل غير موجود بهاي المنشأة");

  const entry = await OrderEntry.create({
    customerId,
    establishmentId,
    amount,
    orderedAt: orderedAt || new Date(),
    notes: notes || "",
    recordedBy: req.user?._id || null,
  });

  return ApiResponse(res, 201, entry, "تم تسجيل الطلبية");
});

// GET /api/order-entries?customerId=...   (لو customerId موجود بيرجع طلبات عميل معين بس)
const listOrderEntries = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const { customerId } = req.query;

  const filter = { establishmentId };
  if (customerId) filter.customerId = customerId;

  const entries = await OrderEntry.find(filter).sort({ orderedAt: -1 });
  return ApiResponse(res, 200, entries);
});

// DELETE /api/order-entries/:id
const deleteOrderEntry = asyncHandler(async (req, res) => {
  const establishmentId = req.tenantId;
  const entry = await OrderEntry.findOneAndDelete({ _id: req.params.id, establishmentId });
  if (!entry) throw new ApiError(404, "السجل غير موجود");
  return ApiResponse(res, 200, null, "تم الحذف");
});

module.exports = { createOrderEntry, listOrderEntries, deleteOrderEntry };