const { z } = require("zod");
const { phone, optionalEmail } = require("./common");

// راوت عام بدون تسجيل دخول إطلاقاً - أعلى خطر بالمشروع كله من ناحية
// مدخلات غير موثوقة، فلازم يكون أشد سكيما تحقق عندنا
const submitLeadSchema = z.object({
  params: z.object({
    slug: z.string().trim().min(1).max(100),
  }),
  body: z.object({
    name: z.string().trim().min(1, "الاسم مطلوب").max(100),
    phone,
    email: optionalEmail,
  }),
});

module.exports = { submitLeadSchema };