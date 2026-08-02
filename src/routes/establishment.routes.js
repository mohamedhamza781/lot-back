const express = require("express");
const {
  createEstablishment,
  listEstablishments,
  getEstablishment,
  updateEstablishment,
} = require("../controllers/establishment.controller");
const { protect, allowRoles } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");
const validate = require("../middleware/validate.middleware");
const { createEstablishmentSchema, updateEstablishmentSchema } = require("../schemas/establishment.schema");
const { objectIdParamsSchema } = require("../schemas/params.schema");

const router = express.Router();

router.use(protect);

router.post("/", allowRoles("super_admin"), validate(createEstablishmentSchema), createEstablishment);
router.get("/", allowRoles("super_admin"), listEstablishments);
router.get("/:id", validate(objectIdParamsSchema), getEstablishment);
router.patch("/:id", resolveTenant, validate(updateEstablishmentSchema), updateEstablishment);

module.exports = router;