const mongoose = require("mongoose");

// سجل بسيط لطلبات العميل يدخله صاحب/موظف المنشأة يدوياً - منفصل تماماً عن
// نظام الفواتير/النقاط (InvoiceSubmission انحذف، وهاد مش بديل له ولا مرتبط
// فيه) - الهدف بس تتبّع تحليلي لسلوك الشراء (قيمة الطلبات، أوقاتها) بدون
// أي علاقة بمنح نقاط.
const orderEntrySchema = new mongoose.Schema(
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
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    // وقت/تاريخ الطلبية الفعلي (ممكن يكون بالماضي لو الموظف بيسجل متأخر) -
    // هاد الحقل الأساسي للتحليلات (أيام/ساعات البيع)، مش createdAt
    orderedAt: {
      type: Date,
      default: Date.now,
    },
    notes: {
      type: String,
      trim: true,
      default: "",
    },
    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

orderEntrySchema.index({ establishmentId: 1, orderedAt: -1 });
orderEntrySchema.index({ customerId: 1, orderedAt: -1 });

module.exports = mongoose.model("OrderEntry", orderEntrySchema);