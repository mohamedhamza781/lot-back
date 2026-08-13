const { z } = require("zod");
const { objectId, hexColor } = require("./common");

const createEstablishmentSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, "اسم المنشأة مطلوب").max(150),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]+$/, "الـ slug لازم يكون أحرف إنجليزية صغيرة وأرقام و- بس")
      .optional(),
    city: z.string().trim().max(100).optional(),
    address: z.string().trim().max(300).optional(),
    whatsappNumber: z.string().trim().max(25).optional(),
    plan: z.enum(["تجريبي", "أساسي", "احترافي"]).optional(),
    logoUrl: z.string().trim().max(500).optional().nullable(),
  }),
});

const footerConfigSchema = z
  .object({
    phone: z.string().trim().max(25).nullable().optional(),
    email: z.string().trim().email().nullable().optional().or(z.literal("")),
    hours: z.string().trim().max(200).nullable().optional(),
    socialLinks: z
      .object({
        instagram: z.string().trim().url().nullable().optional().or(z.literal("")),
        facebook: z.string().trim().url().nullable().optional().or(z.literal("")),
        tiktok: z.string().trim().url().nullable().optional().or(z.literal("")),
      })
      .partial()
      .optional(),
  })
  .partial();

const menuDialogConfigSchema = z
  .object({
    enabled: z.boolean(),
    title: z.string().trim().max(200),
    description: z.string().trim().max(500),
    giftName: z.string().trim().max(150),
  })
  .partial();

const engagementPointsSchema = z
  .object({
    signup: z.coerce.number().min(0),
    visit: z.coerce.number().min(0),
    mealPhoto: z.coerce.number().min(0),
    rating: z.coerce.number().min(0),
    complaint: z.coerce.number().min(0),
    referral: z.coerce.number().min(0),
  })
  .partial();

const botTimingsSchema = z
  .object({
    stallReminderMinutes: z.coerce.number().min(1).max(120),
  })
  .partial();

const notificationSettingsSchema = z
  .object({
    newMessageTitle: z.string().trim().min(1).max(60),
  })
  .partial();

const updateEstablishmentSchema = z.object({
  params: z.object({ id: objectId }),
  body: z
    .object({
      name: z.string().trim().min(1).max(150),
      logoUrl: z.string().trim().max(500).nullable(),
      menuPrimaryColor: hexColor.nullable(),
      aboutText: z.string().trim().max(2000),
      deliveryWhatsAppNumber: z.string().trim().max(20),
      promoText: z.string().trim().max(2000),
      promoTextAudience: z.enum(["all", "selected"]),
      promoTextCustomerIds: z.array(objectId).max(5000),
      adBannerUrl: z.string().trim().max(500).nullable(),
      footerConfig: footerConfigSchema,
      city: z.string().trim().max(100),
      address: z.string().trim().max(300),
      whatsappNumber: z.string().trim().max(25),
      menuDialogConfig: menuDialogConfigSchema,
      engagementPoints: engagementPointsSchema,
      botTimings: botTimingsSchema,
      notificationSettings: notificationSettingsSchema,
      webChatFollowUpsPaused: z.boolean(),
      subscriptionStatus: z.enum(["active", "trial", "suspended", "cancelled"]),
      isActive: z.boolean(),
      plan: z.enum(["تجريبي", "أساسي", "احترافي"]),
    })
    .partial(),
});

module.exports = { createEstablishmentSchema, updateEstablishmentSchema };