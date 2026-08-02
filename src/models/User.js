const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      minlength: 6,
      select: false, // ما يرجع بالـ query إلا إذا طلبناه صراحة
    },
    role: {
      type: String,
      enum: ["super_admin", "establishment_admin", "marketing_manager", "employee"],
      required: true,
      default: "establishment_admin",
    },
    // فاضي/null بس لو كان super_admin. غير هيك لازم يكون مربوط بمنشأة
    establishmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Establishment",
      default: null,
    },
    // اختياري - يفيد لو الموظف مربوط بفرع محدد بس (مش كل فروع المنشأة)
    branchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Branch",
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

// تشفير كلمة السر قبل الحفظ
userSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model("User", userSchema);
