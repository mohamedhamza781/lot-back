const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { User } = require("../models");

function toSafeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    establishmentId: user.establishmentId,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

// GET /api/users   (super_admin فقط - كل حسابات لوحة التحكم)
const listUsers = asyncHandler(async (req, res) => {
  const users = await User.find().sort({ createdAt: -1 });
  return ApiResponse(res, 200, users.map(toSafeUser));
});

// POST /api/users   (super_admin بينشئ حساب جديد - سوبر أدمن أو أدمن منشأة)
const createUser = asyncHandler(async (req, res) => {
  const { name, email, password, role, establishmentId } = req.body;
  if (!name || !email || !password || !role) {
    throw new ApiError(400, "الاسم والإيميل وكلمة السر والدور مطلوبين");
  }
  if (role === "establishment_admin" && !establishmentId) {
    throw new ApiError(400, "لازم تحدد establishmentId لأدمن المنشأة");
  }

  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) throw new ApiError(409, "هذا الإيميل مستخدم من حساب آخر");

  const user = await User.create({
    name,
    email: email.toLowerCase(),
    password,
    role,
    establishmentId: role === "super_admin" ? null : establishmentId,
  });

  return ApiResponse(res, 201, toSafeUser(user), "تم إنشاء الحساب");
});

// PATCH /api/users/:id
const updateUser = asyncHandler(async (req, res) => {
  const { name, email, password, role, establishmentId, isActive } = req.body;

  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, "الحساب غير موجود");

  if (email && email.toLowerCase() !== user.email) {
    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) throw new ApiError(409, "هذا الإيميل مستخدم من حساب آخر");
    user.email = email.toLowerCase();
  }

  if (name !== undefined) user.name = name;
  if (role !== undefined) user.role = role;
  if (establishmentId !== undefined) user.establishmentId = role === "super_admin" ? null : establishmentId;
  if (isActive !== undefined) user.isActive = isActive;
  if (password) user.password = password; // بيتشفر تلقائيًا عبر الـ pre-save hook

  await user.save();

  return ApiResponse(res, 200, toSafeUser(user), "تم تحديث الحساب");
});

// DELETE /api/users/:id
const deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findByIdAndDelete(req.params.id);
  if (!user) throw new ApiError(404, "الحساب غير موجود");
  return ApiResponse(res, 200, null, "تم حذف الحساب");
});

// PATCH /api/users/:id/toggle-status
const toggleUserStatus = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, "الحساب غير موجود");
  user.isActive = !user.isActive;
  await user.save();
  return ApiResponse(res, 200, toSafeUser(user), "تم تحديث حالة الحساب");
});

module.exports = { listUsers, createUser, updateUser, deleteUser, toggleUserStatus };
