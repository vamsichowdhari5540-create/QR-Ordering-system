const bcrypt = require('bcryptjs');
const adminModel = require('../models/adminModel');
const { passwordProblem, setPassword } = require('../utils/staffPassword');
const { disconnectStaff } = require('../sockets');

const TAKEN = 'That login name is already used, maybe by someone switched off. Choose another.';
const notFound = (res) => res.status(404).json({ success: false, error: 'Staff login not found' });

async function listStaff(req, res) {
  res.json({ success: true, staff: await adminModel.listStaff() });
}

async function addStaff(req, res) {
  const { name, loginName, role, password } = req.body;
  const problem = passwordProblem(password, loginName);
  if (problem) return res.status(400).json({ success: false, error: problem });

  try {
    const id = await adminModel.createAdmin({
      email: loginName, passwordHash: await bcrypt.hash(password, 12), name, role,
    });
    res.status(201).json({ success: true, staff: { id, name, loginName, role, active: true } });
  } catch (err) {
    if (err.code !== '23505') throw err; // unique_violation
    res.status(409).json({ success: false, error: TAKEN });
  }
}

// The owner's own login is left out of both of these, so a mistake here can't
// lock the owner out. `npm run set-password` changes that one.
async function setStaffActive(req, res) {
  const { id } = req.params;
  if (!(await adminModel.setStaffActive(id, req.body.active))) return notFound(res);
  if (!req.body.active) disconnectStaff(id);
  res.json({ success: true });
}

async function resetStaffPassword(req, res) {
  const staff = await adminModel.findStaff(req.params.id);
  if (!staff) return notFound(res);
  const problem = passwordProblem(req.body.password, staff.loginName);
  if (problem) return res.status(400).json({ success: false, error: problem });

  await setPassword(staff, req.body.password);
  disconnectStaff(staff.id);
  res.json({ success: true });
}

module.exports = { listStaff, addStaff, setStaffActive, resetStaffPassword };
