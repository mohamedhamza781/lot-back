const ApiError = require("../utils/ApiError");

// Middleware فاليديشن موحّد لكل الـ controllers - بياخد zod schema وبيتحقق من
// body/query/params مع بعض، وبيرجع كل أخطاء الفاليديشن دفعة وحدة (بدل ما
// يوقف عالأول خطأ). الـ schema بس محتاج يعرّف المفاتيح يلي فعلاً بدها تحقق
// (body مثلاً)، والباقي (query/params) بيضل متل ما كان لو مش معرّف بالـ schema.
function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse({
      body: req.body,
      query: req.query,
      params: req.params,
    });

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.slice(1).join(".") || issue.path.join("."),
        message: issue.message,
      }));
      return next(new ApiError(400, "بيانات غير صالحة", details));
    }

    if (result.data.body !== undefined) req.body = result.data.body;
    if (result.data.query !== undefined) req.query = result.data.query;
    if (result.data.params !== undefined) req.params = result.data.params;

    next();
  };
}

module.exports = validate;