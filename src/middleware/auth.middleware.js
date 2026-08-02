const jwt = require("jsonwebtoken");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { User } = require("../models");

// يتأكد إنه في توكن صالح ويجيب المستخدم ويحطه بـ req.user
const protect = asyncHandler(async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new ApiError(401, "غير مصرح، لازم تسجل دخول");
  }

  const token = authHeader.split(" ")[1];

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    throw new ApiError(401, "التوكن غير صالح أو منتهي");
  }

  const user = await User.findById(decoded.id);
  if (!user || !user.isActive) {
    throw new ApiError(401, "المستخدم غير موجود أو غير مفعّل");
  }

  req.user = user;
  next();
});

// يسمح فقط لأدوار معينة (مثلاً super_admin بس)
function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new ApiError(403, "ما عندك صلاحية تعمل هاد الإجراء");
    }
    next();
  };
}

module.exports = { protect, allowRoles };
