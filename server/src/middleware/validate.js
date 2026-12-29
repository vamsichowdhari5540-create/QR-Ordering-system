const { validationResult } = require('express-validator');

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const list = errors.array();
    // The screens show `error`; `errors` has the details of every field.
    return res.status(400).json({ success: false, error: list[0].msg, errors: list });
  }
  next();
}

module.exports = { validate };
