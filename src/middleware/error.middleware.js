const ApiError = require("../utils/ApiError");

function errorMiddleware(err, req, res, next) {
  let statusCode = err.isApiError ? err.statusCode : 500;
  let message = err.message || "خطأ بالسيرفر";
  let details = err.details || null;

  // خطأ Mongoose Validation
  if (err.name === "ValidationError") {
    statusCode = 400;
    message = "بيانات غير صالحة";
    details = Object.values(err.errors).map((e) => e.message);
  }

  // خطأ تكرار unique field بالـ MongoDB
  if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyValue || {})[0];
    message = `القيمة تبع "${field}" مستخدمة مسبقاً`;
  }

  if (process.env.NODE_ENV !== "production") {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message,
    details,
  });
}

function notFoundMiddleware(req, res, next) {
  next(new ApiError(404, `المسار غير موجود: ${req.originalUrl}`));
}

module.exports = { errorMiddleware, notFoundMiddleware };
