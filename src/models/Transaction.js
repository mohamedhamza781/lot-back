const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      required: true,
      index: true,
    },

    type: {
      type: String,
      enum: ["purchase", "redeem"],
      required: true,
    },

    // لعمليات الشراء: المبلغ المصروف والنقاط المكتسبة منه
    amount: {
      type: Number,
      default: 0,
      min: 0,
    },
    pointsEarned: {
      type: Number,
      default: 0,
    },

    // لعمليات الاستبدال: أي جائزة اتاخدت وكم نقطة خصمت
    rewardId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Reward",
      default: null,
    },
    pointsSpent: {
      type: Number,
      default: 0,
    },

    // مين سجل العملية (موظف/صاحب المطعم) - يفيد بالتدقيق لاحقاً
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    notes: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { timestamps: true }
);

transactionSchema.index({ establishmentId: 1, createdAt: -1 });

module.exports = mongoose.model("Transaction", transactionSchema);
