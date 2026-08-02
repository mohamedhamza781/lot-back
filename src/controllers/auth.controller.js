const jwt = require("jsonwebtoken");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const { User } = require("../models");

function signToken(user) {
  return jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });
}

function toSafeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    establishmentId: user.establishmentId,
  };
}

// POST /api/auth/login
const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    throw new ApiError(400, "الإيميل وكلمة السر مطلوبين");
  }

  const user = await User.findOne({ email: email.toLowerCase() }).select("+password");
  if (!user || !(await user.comparePassword(password))) {
    throw new ApiError(401, "بيانات الدخول غير صحيحة");
  }
  if (!user.isActive) {
    throw new ApiError(403, "هاد الحساب موقوف");
  }

  const token = signToken(user);
  return ApiResponse(res, 200, { token, user: toSafeUser(user) }, "تم تسجيل الدخول");
});

// GET /api/auth/me
const me = asyncHandler(async (req, res) => {
  return ApiResponse(res, 200, toSafeUser(req.user), "بيانات المستخدم الحالي");
});

module.exports = { login, me };
