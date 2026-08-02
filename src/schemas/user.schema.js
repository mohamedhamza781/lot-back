const { z } = require("zod");
const { objectId } = require("./common");

const ROLES = ["super_admin", "establishment_admin", "marketing_manager", "employee"];

const createUserSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2, "الاسم قصير جداً").max(100),
      email: z.string().trim().toLowerCase().email("إيميل غير صالح"),
      password: z.string().min(6, "كلمة السر لازم تكون ٦ أحرف على الأقل"),
      role: z.enum(ROLES, { errorMap: () => ({ message: "دور غير معروف" }) }),
      establishmentId: objectId.optional().nullable(),
    })
    // أي دور غير super_admin لازم يكون مربوط بمنشأة - نفس الشرط الموجود
    // أصلاً بالكنترولر، بس هلق موثّق ومتحقق منه بشكل صريح بالسكيما كمان
    .refine((data) => data.role === "super_admin" || Boolean(data.establishmentId), {
      message: "لازم تحدد establishmentId لأي دور غير super_admin",
      path: ["establishmentId"],
    }),
});

const updateUserSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    name: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().toLowerCase().email("إيميل غير صالح").optional(),
    password: z.string().min(6, "كلمة السر لازم تكون ٦ أحرف على الأقل").optional(),
    role: z.enum(ROLES).optional(),
    establishmentId: objectId.optional().nullable(),
    isActive: z.boolean().optional(),
  }),
});

module.exports = { createUserSchema, updateUserSchema };