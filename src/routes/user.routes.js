const express = require("express");
const {
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  toggleUserStatus,
} = require("../controllers/user.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const validate = require("../middleware/validate.middleware");
const { createUserSchema, updateUserSchema } = require("../schemas/user.schema");
const { objectIdParamsSchema } = require("../schemas/params.schema");

const router = express.Router();

router.use(protect, allowRoles("super_admin"));

router.get("/", listUsers);
router.post("/", validate(createUserSchema), createUser);
router.patch("/:id", validate(updateUserSchema), updateUser);
router.delete("/:id", validate(objectIdParamsSchema), deleteUser);
router.patch("/:id/toggle-status", validate(objectIdParamsSchema), toggleUserStatus);

module.exports = router;