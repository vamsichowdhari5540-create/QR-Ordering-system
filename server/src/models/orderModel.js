const crypto = require('crypto');
const pool = require('../config/db');
const { NEXT_ORDER_NUMBER } = require('../utils/ids');
const { calculateGst, round2 } = require('../utils/gst');
const { allocatePayment } = require('../utils/splitPayment');
const { getItemsByIds, getVariantsByIds, getOptionsForItems } = require('./menuModel');
const { findOrCreateCustomer } = require('./customerModel');
const sessionModel = require('./sessionModel');

class OrderValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OrderValidationError';
    this.status = 400;
  }
}

// Checks the chosen options against the menu and adds up what they cost. The
// phone sends option names, so a name is priced in every group that offers it,
// exactly as the phone shows it.
function priceOptions(item, chosen, options) {
  const names = [...new Set(chosen || [])];
  if (names.length === 0) return { names, extra: 0 };

  if (!names.every((name) => options.some((o) => o.name === name))) {
    throw new OrderValidationError(`An option for ${item.name} is no longer on the menu`);
  }
  const picked = options.filter((o) => names.includes(o.name));
  for (const { modifierId, groupName, type } of picked) {
    if (type === 'RADIO' && picked.filter((o) => o.modifierId === modifierId).length > 1) {
      throw new OrderValidationError(`Choose only one ${groupName} for ${item.name}`);
    }
  }
  return { names, extra: picked.reduce((sum, o) => sum + Number(o.priceModifier), 0) };
}

// Recomputes every price from the DB — client-submitted prices/totals are never trusted.
async function priceCartItems(conn, cartItems) {
  const items = await getItemsByIds(cartItems.map((l) => l.itemId), conn);
  const variants = await getVariantsByIds(cartItems.map((l) => l.variantId).filter(Boolean), conn);
  const options = await getOptionsForItems(
    cartItems.filter((l) => l.modifiers?.length > 0).map((l) => l.itemId),
    conn
  );

  const priced = [];
  let subtotal = 0;

  for (const line of cartItems) {
    const item = items.find((i) => i.id === Number(line.itemId));
    if (!item) throw new OrderValidationError(`Item ${line.itemId} does not exist`);
    if (!item.available) throw new OrderValidationError(`${item.name} is no longer available`);

    const quantity = Number(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new OrderValidationError(`Invalid quantity for ${item.name}`);
    }

    let unitPrice = Number(item.basePrice);
    let variant = null;
    if (line.variantId) {
      variant = variants.find((v) => v.id === Number(line.variantId));
      if (!variant || variant.itemId !== item.id) {
        throw new OrderValidationError(`Invalid variant for ${item.name}`);
      }
      unitPrice += Number(variant.priceModifier);
    } else if (item.hasVariants) {
      throw new OrderValidationError(`Choose a size for ${item.name}`);
    }
    const chosen = priceOptions(item, line.modifiers, options.filter((o) => o.itemId === item.id));
    unitPrice = round2(unitPrice + chosen.extra);

    const itemTotal = round2(unitPrice * quantity);
    subtotal = round2(subtotal + itemTotal);

    priced.push({
      itemId: item.id,
      itemName: item.name,
      quantity,
      variantId: variant ? variant.id : null,
      variantName: variant ? variant.name : null,
      selectedModifiers: chosen.names,
      specialNotes: (line.specialNotes || '').slice(0, 500),
      itemPrice: unitPrice,
      itemTotal,
    });
  }

  return { priced, subtotal };
}

async function findOrderIdByRequest(requestId, conn) {
  if (!requestId) return null;
  const [rows] = await conn.query('SELECT id FROM orders WHERE requestId = :requestId', { requestId });
  return rows[0]?.id || null;
}

async function createOrder({ tableId, customer, items, requestId = null }) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new OrderValidationError('Cart is empty');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Looked up before the table is touched, so that a late retry can't reopen a
    // closed table, and again once the lock is held, in case the first tap was
    // still being saved.
    let existingId = await findOrderIdByRequest(requestId, conn);
    let session = null;
    if (!existingId) {
      session = await sessionModel.lockOrOpenSessionForTable(tableId, conn);
      existingId = await findOrderIdByRequest(requestId, conn);
    }
    if (existingId) {
      await conn.rollback();
      return getOrderById(existingId);
    }

    const { priced, subtotal } = await priceCartItems(conn, items);
    const { cgstAmount, sgstAmount, taxTotal, grandTotal } = calculateGst(subtotal);

    const customerId = await findOrCreateCustomer(conn, customer);
    // Order ids are sequential and meant to be — they're printed on receipts
    // and read aloud at pickup. This is the actual secret the public order-
    // status page checks, so it must be unguessable and never derived from
    // anything predictable (order id, table, timestamp).
    const accessToken = crypto.randomBytes(24).toString('hex');

    // This also marks the table as active: the row's trigger sets lastActivityAt.
    await sessionModel.addToSessionTotals(session.id, { amount: subtotal, tax: taxTotal }, conn);

    // Taking the day's next number makes every other new order wait until this
    // one commits, so it happens last and together with everything that needs it.
    // Every order is paid at the counter, so it is confirmed immediately.
    const [{ orderId }] = await conn.query(
      `WITH next_number AS (${NEXT_ORDER_NUMBER}),
       placed AS (
         INSERT INTO orders
           (id, sessionId, tableId, customerId, customerName, status,
            subtotal, cgstAmount, sgstAmount, taxTotal, grandTotal, accessToken, requestId)
         SELECT id, :sessionId::text, :tableId::int, :customerId::int, :customerName::text, 'CONFIRMED',
            :subtotal::numeric, :cgstAmount::numeric, :sgstAmount::numeric, :taxTotal::numeric,
            :grandTotal::numeric, :accessToken::text, :requestId::uuid
         FROM next_number
         RETURNING id
       )
       INSERT INTO order_items
         (orderId, itemId, itemName, quantity, variantId, variantName, selectedModifiers,
          specialNotes, itemPrice, itemTotal)
       SELECT placed.id, l.itemId, l.itemName, l.quantity, l.variantId, l.variantName,
              l.selectedModifiers, l.specialNotes, l.itemPrice, l.itemTotal
       FROM placed, jsonb_to_recordset(:lines::jsonb) AS l(
         line int, itemId int, itemName text, quantity int, variantId int, variantName text,
         selectedModifiers jsonb, specialNotes text, itemPrice numeric, itemTotal numeric)
       ORDER BY l.line
       RETURNING orderId`,
      {
        sessionId: session.id,
        tableId,
        customerId,
        customerName: customer.name,
        subtotal,
        cgstAmount,
        sgstAmount,
        taxTotal,
        grandTotal,
        accessToken,
        requestId,
        lines: JSON.stringify(priced.map((l, line) => ({ line, ...l }))),
      }
    );

    await conn.commit();
    return getOrderById(orderId);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function getOrderById(orderId) {
  const [orders] = await pool.query('SELECT * FROM orders WHERE id = :orderId', { orderId });
  const order = orders[0];
  if (!order) return null;

  const [items] = await pool.query(
    'SELECT * FROM order_items WHERE orderId = :orderId ORDER BY id',
    { orderId }
  );
  return {
    ...order,
    items: items.map((item) => ({
      ...item,
      // Real MySQL's JSON columns come back already decoded; MariaDB (e.g.
      // local XAMPP) stores JSON as plain text and returns it as a string.
      // Only parse when the driver actually handed back a string.
      selectedModifiers:
        typeof item.selectedModifiers === 'string'
          ? JSON.parse(item.selectedModifiers)
          : item.selectedModifiers || [],
    })),
  };
}

// Public order-status page: the caller must present the token issued when
// this order was created. Same lookup either way (valid id + wrong/missing
// token vs. no such id) so a guess can't be told apart from a real order it
// doesn't own — that distinction is exactly what would make ids guessable.
async function getOrderByIdForCustomer(orderId, token) {
  if (!token || typeof token !== 'string') return null;
  const order = await getOrderById(orderId);
  if (!order || !order.accessToken) return null;

  const a = Buffer.from(order.accessToken);
  const b = Buffer.from(token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return order;
}

const BAD_SPLIT = 'BAD_SPLIT';

// Records the money for these orders. Skips any already paid, so the first
// method and staff member on record are never overwritten.
async function markPaid(orders, { paymentMethod, cashAmount, staffId }, conn) {
  const parts = allocatePayment(orders, { paymentMethod, cashAmount });
  if (!parts) return { error: BAD_SPLIT };
  for (const part of parts) {
    await conn.query(
      `UPDATE orders SET paidAt = NOW(), paymentMethod = :paymentMethod, cashPaid = :cashPaid,
         settledBy = :staffId
       WHERE id = :id AND paidAt IS NULL`,
      { ...part, staffId }
    );
  }
  return {};
}

// Fixes the method on a whole bill: every order the same guest paid for in the
// same settlement, which all carry the same paidAt. Who first took the money and
// when stay as they were.
async function correctPaymentMethod(orderId, { paymentMethod, cashAmount, staffId }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT paidAt FROM orders WHERE id = :orderId', { orderId });
    const [bill] = await conn.query(
      `SELECT o.id, o.grandTotal FROM orders o JOIN orders chosen ON chosen.id = :orderId
       WHERE o.sessionId = chosen.sessionId
         AND o.customerId IS NOT DISTINCT FROM chosen.customerId
         AND o.paidAt = chosen.paidAt
       ORDER BY o.createdAt, o.id
       FOR UPDATE OF o`,
      { orderId }
    );
    const parts = bill.length > 0 ? allocatePayment(bill, { paymentMethod, cashAmount }) : null;
    let error = null;
    if (!rows[0]) error = 'NOT_FOUND';
    else if (!rows[0].paidAt) error = 'NOT_PAID';
    else if (!parts) error = BAD_SPLIT;
    if (error) {
      await conn.rollback();
      return { error };
    }

    for (const part of parts) {
      await conn.query(
        `UPDATE orders SET paymentMethod = :paymentMethod, cashPaid = :cashPaid,
           paymentCorrectedBy = :staffId, paymentCorrectedAt = NOW()
         WHERE id = :id
           AND (paymentMethod IS DISTINCT FROM :paymentMethod
                OR cashPaid IS DISTINCT FROM :cashPaid::numeric)`,
        { ...part, staffId }
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return { order: await getOrderById(orderId) };
}

async function markKotPrinted(orderId) {
  await pool.query('UPDATE orders SET kotPrintedAt = NOW() WHERE id = :orderId', { orderId });
}

async function markReceiptPrinted(orderId) {
  await pool.query('UPDATE orders SET receiptPrintedAt = NOW() WHERE id = :orderId', { orderId });
}

// Moves an order forward only from the states that allow it, in one statement,
// so a tap on an out-of-date screen can't revive a cancelled order. Repeating a
// tap that already worked is not an error.
async function moveOrder(orderId, { to, from, stamp = '' }) {
  const [result] = await pool.query(
    `UPDATE orders SET status = :to${stamp} WHERE id = :orderId AND status IN (:from)`,
    { orderId, to, from }
  );
  const order = await getOrderById(orderId);
  if (!order) return { error: 'NOT_FOUND' };
  if (result.affectedRows === 0 && order.status !== to) {
    return { error: order.status === 'CANCELLED' ? 'CANCELLED' : 'ALREADY_SERVED' };
  }
  return { order };
}

// READY is normally first, but the owner may hand food over without waiting for it.
function completeOrder(orderId) {
  return moveOrder(orderId, {
    to: 'COMPLETED',
    from: ['CONFIRMED', 'READY'],
    stamp: ', completedAt = NOW()',
  });
}

// Guest changed their mind. Voids the order and unwinds its value from the running
// table bill, so the session total stays honest. Anything already served is off-limits.
async function cancelOrder(orderId, { reason = null, staffId = null } = {}) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query('SELECT * FROM orders WHERE id = :orderId FOR UPDATE', {
      orderId,
    });
    const order = rows[0];

    if (!order) {
      await conn.rollback();
      return { error: 'NOT_FOUND' };
    }
    if (order.status === 'CANCELLED') {
      await conn.rollback();
      return { error: 'ALREADY_CANCELLED' };
    }
    if (order.status === 'COMPLETED') {
      await conn.rollback();
      return { error: 'ALREADY_SERVED' };
    }

    await conn.query(
      `UPDATE orders SET status = 'CANCELLED', cancelledAt = NOW(),
         cancelReason = :reason, cancelledBy = :staffId
       WHERE id = :orderId`,
      { orderId, reason, staffId }
    );
    await sessionModel.addToSessionTotals(
      order.sessionId,
      { amount: -Number(order.subtotal), tax: -Number(order.taxTotal) },
      conn
    );
    await sessionModel.touchSession(order.sessionId, conn);

    // If that was the table's only order, there's nothing left to bill — free
    // the table now instead of leaving it stuck "awaiting bill" with no
    // orders and no way to settle it until the idle timeout eventually closes it.
    const [[{ activeCount }]] = await conn.query(
      `SELECT COUNT(*) AS activeCount FROM orders WHERE sessionId = :sessionId AND status != 'CANCELLED'`,
      { sessionId: order.sessionId }
    );
    if (activeCount === 0) {
      await conn.query(
        `UPDATE table_sessions SET status = 'CLOSED', closedAt = NOW() WHERE id = :sessionId`,
        { sessionId: order.sessionId }
      );
    }

    await conn.commit();
    return { order: await getOrderById(orderId) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Kitchen has finished cooking — order is ready to be picked up/served.
function markReady(orderId) {
  return moveOrder(orderId, { to: 'READY', from: ['CONFIRMED'] });
}

async function getPendingOrders() {
  const [rows] = await pool.query(
    `SELECT * FROM orders WHERE status IN ('CONFIRMED', 'READY') ORDER BY createdAt`
  );
  return rows;
}

// Everything the kitchen still needs to cook, oldest first, with full item detail.
async function getKitchenQueue() {
  const [rows] = await pool.query(
    `SELECT id FROM orders WHERE status = 'CONFIRMED' ORDER BY createdAt`
  );
  return Promise.all(rows.map((row) => getOrderById(row.id)));
}

module.exports = {
  OrderValidationError,
  createOrder,
  getOrderById,
  getOrderByIdForCustomer,
  markKotPrinted,
  markReceiptPrinted,
  completeOrder,
  cancelOrder,
  markPaid,
  correctPaymentMethod,
  markReady,
  getPendingOrders,
  getKitchenQueue,
};
