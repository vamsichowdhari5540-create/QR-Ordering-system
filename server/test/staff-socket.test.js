process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { tokenFor } = require('./helpers/staffTokens');
const { verifySocketToken } = require('../src/middleware/auth');
const { initSockets, emitNewOrder } = require('../src/sockets');

const token = tokenFor;

test('floor staff can join the live order channel', async () => {
  for (const role of ['OWNER', 'SERVER']) assert.equal((await verifySocketToken(token(role))).role, role);
});

test('kitchen accounts and logins with no role cannot join it', async () => {
  for (const role of ['KITCHEN', undefined]) await assert.rejects(verifySocketToken(token(role)));
});

test('a new order is announced without the customer\'s access token', () => {
  const io = initSockets(http.createServer());
  const sent = [];
  io.of('/admin').emit = (event, payload) => sent.push([event, payload]);
  emitNewOrder({ id: 'ORD-1', accessToken: 'secret' });
  io.close();
  assert.deepEqual(sent, [['order:new', { id: 'ORD-1' }]]);
});
