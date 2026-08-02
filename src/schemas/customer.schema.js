const { z } = require("zod");
const { objectId, phone, optionalEmail } = require("./common");

const createCustomerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, "الاسم مطلوب").max(100),
    phone,
    email: optionalEmail,
    tier: z.enum(["bronze", "silver", "gold", "platinum"]).optional(),
    segment: z.enum(["new", "active", "at_risk", "lost"]).optional(),
    points: z.coerce.number().min(0).optional(),
    visits: z.coerce.number().int().min(0).optional(),
  }),
});

const updateCustomerSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    name: z.string().trim().min(1).max(100).optional(),
    phone: phone.optional(),
    email: optionalEmail,
  }),
});

module.exports = { createCustomerSchema, updateCustomerSchema };