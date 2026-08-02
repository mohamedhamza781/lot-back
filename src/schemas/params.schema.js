const { z } = require("zod");
const { objectId } = require("./common");

// سكيما عامة لأي راوت بس بيحتاج يتحقق من إنه :id بشكل صحيح (DELETE، أو أي
// PATCH بدون body حقيقي زي toggle-status) - بدون ما نضطر نكرر نفس التعريف
// بكل ملف schema لحاله
const objectIdParamsSchema = z.object({
  params: z.object({ id: objectId }),
});

module.exports = { objectIdParamsSchema };