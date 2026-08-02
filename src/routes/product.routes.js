const express = require("express");
const { createProduct, listProducts, updateProduct, deleteProduct } = require("../controllers/product.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", allowRoles("establishment_admin", "super_admin"), createProduct);
router.get("/", listProducts);
router.patch("/:id", allowRoles("establishment_admin", "super_admin"), updateProduct);
router.delete("/:id", allowRoles("establishment_admin", "super_admin"), deleteProduct);

module.exports = router;
