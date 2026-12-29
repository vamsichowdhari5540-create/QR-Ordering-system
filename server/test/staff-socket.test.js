process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const { verifySocketToken } = require('../src/middleware/auth');
const { initSockets, emitNewOrder } = require('../src/sockets');

const token = (role) => jwt.sign({ sub: 1, role }, process.env.JWT_SECRET);

test('floor staff can join the live order channel', () => {
  for (const role of ['OWNER', 'SERVER']) assert.equal(verifySocketToken(token(role)).role, role);
});

test('kitchen accounts and logins with no role cannot join it', () => {
  for (const role of ['KITCHEN', undefined]) assert.throws(() => verifySocketToken(token(role)));
});

test('a new order is announced without the customer\'s access token', () => {
  const io = initSockets(http.createServer());
  const sent = [];
  io.of('/admin').emit = (event, payload) => sent.push([event, payload]);
  emitNewOrder({ id: 'ORD-1', accessToken: 'secret' });
  io.close();
  assert.deepEqual(sent, [['order:new', { id: 'ORD-1' }]]);
});
