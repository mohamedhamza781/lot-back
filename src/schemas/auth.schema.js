const { z } = require("zod");

const loginSchema = z.object({
  body: z.object({
    email: z.string().trim().toLowerCase().email("إيميل غير صالح"),
    // ما منتحقق من شكل/طول الباسورد هون (مش المكان المناسب) - بس لازم
    // يكون موجود كنص، عشان ما توصل قيمة فاضية/undefined لـ bcrypt.compare
    password: z.string().min(1, "كلمة السر مطلوبة"),
  }),
});

module.exports = { loginSchema };