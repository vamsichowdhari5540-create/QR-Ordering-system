// A stand-in for Postgres that speaks just enough of its protocol to accept
// queries, and can cut connections at the moments that matter.
const net = require('node:net');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const message = (type, body = Buffer.alloc(0)) => {
  const length = Buffer.alloc(4);
  length.writeInt32BE(body.length + 4);
  return Buffer.concat([Buffer.from(type), length, body]);
};
const done = (tag) => Buffer.concat([message('C', Buffer.from(`${tag}\0`)), message('Z', Buffer.from('I'))]);

let sockets = [];
let queries = [];
let refuseNext = 0; // cut this many new connections before they are ready
let cutOn = null; // cut the connection when this SQL arrives
let postgres;
let pool;

function serve(socket) {
  sockets.push(socket);
  socket.on('error', () => {});
  let started = false;
  let buffered = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    if (!started) {
      if (refuseNext > 0) {
        refuseNext -= 1;
        socket.destroy();
        return;
      }
      started = true;
      buffered = Buffer.alloc(0);
      socket.write(Buffer.concat([message('R', Buffer.alloc(4)), message('Z', Buffer.from('I'))]));
      return;
    }
    while (buffered.length >= 5 && buffered.length >= buffered.readInt32BE(1) + 1) {
      const type = String.fromCharCode(buffered[0]);
      const end = buffered.readInt32BE(1) + 1;
      const text = buffered.subarray(5, end).toString().replace(/\0/g, ' ').trim();
      buffered = buffered.subarray(end);
      if (type === 'Q' || type === 'P') {
        queries.push(text);
        if (cutOn && text.includes(cutOn)) {
          socket.destroy();
          return;
        }
      }
      if (type === 'Q') socket.write(done(text));
      if (type === 'S') {
        socket.write(Buffer.concat([message('1'), message('2'), message('n'), done('SELECT 0')]));
      }
    }
  });
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function cutEverything() {
  sockets.forEach((s) => s.destroy());
  sockets = [];
  await pause(50);
}

before(async () => {
  postgres = net.createServer(serve).listen(0, '127.0.0.1');
  await new Promise((resolve) => postgres.once('listening', resolve));
  Object.assign(process.env, {
    DB_HOST: '127.0.0.1', DB_PORT: String(postgres.address().port),
    DB_USER: 'test', DB_PASSWORD: 'test', DB_NAME: 'test', DB_SSL: 'false',
  });
  pool = require('../src/config/db');
});
after(() => {
  sockets.forEach((s) => s.destroy());
  postgres.close();
});
beforeEach(() => {
  queries = [];
  refuseNext = 0;
  cutOn = null;
});

test('losing an idle connection does not take the server down', async () => {
  await pool.query('SELECT 1');
  await cutEverything();
  await pool.query('SELECT 2');
});

test('losing the connection during a transaction fails only that request', async () => {
  const conn = await pool.getConnection();
  await conn.beginTransaction();
  await cutEverything();
  await assert.rejects(conn.query('SELECT 1'));
  await conn.rollback(); // must not throw, or it would hide what really went wrong
  conn.release();
  await pool.query('SELECT 2');
});

test('a connection that fails to open is tried once more', async () => {
  await cutEverything();
  refuseNext = 1;
  await pool.query('SELECT 1');

  await cutEverything();
  refuseNext = 1;
  const conn = await pool.getConnection();
  await conn.query('SELECT 2');
  conn.release();
});

test('a database that stays down is reported, not retried forever', async () => {
  await cutEverything();
  refuseNext = 5;
  await assert.rejects(pool.query('SELECT 1'));
  assert.equal(refuseNext, 3);
});

test('a query that may have reached the database is never sent twice', async () => {
  cutOn = 'INSERT';
  await assert.rejects(pool.query('INSERT INTO orders DEFAULT VALUES'));
  assert.equal(queries.filter((q) => q.includes('INSERT')).length, 1);
});
