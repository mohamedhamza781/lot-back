const { z } = require("zod");
const { objectId } = require("./common");

const recordPurchaseSchema = z.object({
  body: z.object({
    customerId: objectId,
    amount: z.coerce.number().positive("مبلغ الشراء لازم يكون أكبر من صفر"),
    notes: z.string().trim().max(500).optional(),
  }),
});

const redeemRewardSchema = z.object({
  body: z.object({
    customerId: objectId,
    rewardId: objectId,
  }),
});

const redeemForDiscountSchema = z.object({
  body: z.object({
    customerId: objectId,
    points: z.coerce.number().positive("عدد النقاط لازم يكون أكبر من صفر"),
  }),
});

module.exports = { recordPurchaseSchema, redeemRewardSchema, redeemForDiscountSchema };