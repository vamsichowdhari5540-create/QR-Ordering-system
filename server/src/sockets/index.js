const { Server } = require('socket.io');
const { verifySocketToken } = require('../middleware/auth');

let ioInstance = null;
let adminNamespace = null;
let customerNamespace = null;

const staffRoom = (id) => `staff:${id}`;

function initSockets(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL?.trim(),
      credentials: true,
    },
  });

  // /admin — staff only, checked in the handshake. It only says when to refresh.
  adminNamespace = ioInstance.of('/admin');
  adminNamespace.use(async (socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Unauthorized'));
    try {
      socket.admin = await verifySocketToken(token);
      next();
    } catch (err) {
      next(new Error('Unauthorized'));
    }
  });
  adminNamespace.on('connection', (socket) => {
    socket.join(staffRoom(socket.admin.id));
    socket.on('disconnect', () => {});
  });

  // /customer — read-only, no auth required, no privileged events accepted.
  customerNamespace = ioInstance.of('/customer');
  customerNamespace.on('connection', (socket) => {
    const tableId = socket.handshake.query && socket.handshake.query.table;
    if (tableId) socket.join(`table:${tableId}`);
    socket.on('disconnect', () => {});
  });

  return ioInstance;
}

// Ends live updates for someone switched off or given a new password.
function disconnectStaff(id) {
  if (adminNamespace) adminNamespace.in(staffRoom(id)).disconnectSockets(true);
}

// No details on purpose: each screen then asks for what its own login may see.
function announceChange() {
  if (adminNamespace) adminNamespace.emit('changed');
}

// Broadcast to every customer tab — matches the spec's "removes from all phones instantly".
function emitItemUnavailable(item) {
  if (customerNamespace) customerNamespace.emit('item:unavailable', item);
}

function emitItemAvailable(item) {
  if (customerNamespace) customerNamespace.emit('item:available', item);
}

module.exports = {
  initSockets,
  disconnectStaff,
  announceChange,
  emitItemUnavailable,
  emitItemAvailable,
};
