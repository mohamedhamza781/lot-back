const express = require("express");
const { createCategory, listCategories, updateCategory, deleteCategory } = require("../controllers/category.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const { cacheRoute } = require("../middleware/cache.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", allowRoles("establishment_admin", "super_admin"), createCategory);
router.get("/", cacheRoute("categories"), listCategories);
router.patch("/:id", allowRoles("establishment_admin", "super_admin"), updateCategory);
router.delete("/:id", allowRoles("establishment_admin", "super_admin"), deleteCategory);

module.exports = router;