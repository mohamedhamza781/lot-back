const express = require("express");
const { createBranch, listBranches, updateBranch, deleteBranch } = require("../controllers/branch.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const { cacheRoute } = require("../middleware/cache.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", allowRoles("establishment_admin", "super_admin"), createBranch);
router.get("/", cacheRoute("branches"), listBranches);
router.patch("/:id", allowRoles("establishment_admin", "super_admin"), updateBranch);
router.delete("/:id", allowRoles("establishment_admin", "super_admin"), deleteBranch);

module.exports = router;