const mongoose = require("mongoose");

const categorySchema = new mongoose.Schema(
  {
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // ترتيب ظهور الفئة بالمنيو (0 = أول واحدة)
    order: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

categorySchema.index({ establishmentId: 1, order: 1 });

module.exports = mongoose.model("Category", categorySchema);
