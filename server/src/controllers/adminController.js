const orderModel = require('../models/orderModel');
const sessionModel = require('../models/sessionModel');
const menuModel = require('../models/menuModel');
const printJobModel = require('../models/printJobModel');
const ledgerModel = require('../models/ledgerModel');
const customerModel = require('../models/customerModel');
const cashCountModel = require('../models/cashCountModel');
const pool = require('../config/db');
const { billTotal } = require('../utils/splitPayment');
const { alerts } = require('../utils/alerts');
const { staffOrder, kitchenTicket } = require('../utils/orderViews');
const { buildKotPayload } = require('../printing/kotGenerator');
const { buildReceiptPayload } = require('../printing/receiptGenerator');
const { buildFinalBillPayload } = require('../printing/finalBillGenerator');
const { buildDayStatement } = require('../printing/statementGenerator');
const {
  emitOrderStatusChange,
  emitSessionClosed,
  emitItemUnavailable,
  emitItemAvailable,
} = require('../sockets');

// Full menu for the admin "Today's Menu" screen — every category and item, unfiltered.
async function getFullMenu(req, res) {
  const categories = await menuModel.getFullMenuForAdmin();
  res.json({ success: true, categories });
}

// Order detail for the ledger panels (owner + floor server). Deliberately
// separate from the public, token-gated GET /api/orders/:orderId — staff
// access is proven by their JWT, not by knowing a per-order secret, and
// conflating the two would mean either weakening the customer-facing check
// or making the dashboards carry tokens around for no reason.
async function getOrderDetail(req, res) {
  const order = await orderModel.getOrderById(req.params.orderId);
  if (!order) return res.status(404).json({ success: false, error: 'Order not found' });
  res.json({ success: true, order: staffOrder(order) });
}

async function getDashboard(req, res) {
  const isOwner = req.admin.role === 'OWNER';

  const [activeSessions, pendingOrders, daySummary] = await Promise.all([
    sessionModel.getActiveSessions(),
    orderModel.getPendingOrders(),
    // Money never leaves the server for a floor-server session.
    isOwner ? ledgerModel.getDaySummary() : Promise.resolve(null),
  ]);

  res.json({
    success: true,
    role: req.admin.role,
    totalTables: Number(process.env.TOTAL_TABLES) || 15,
    activeSessions,
    pendingOrders: pendingOrders.map(staffOrder),
    ...(isOwner ? { dayRevenue: daySummary.totalRevenue, dayStats: daySummary } : {}),
  });
}

async function printKot(req, res) {
  const order = await orderModel.getOrderById(req.params.orderId);
  if (!order) return res.status(404).json({ success: false, error: 'Order not found' });

  const job = await printJobModel.enqueue(order.id, 'KOT', buildKotPayload(order));
  await orderModel.markKotPrinted(order.id);
  if (order.status === 'PENDING') {
    await pool.query(`UPDATE orders SET status = 'CONFIRMED' WHERE id = :id`, { id: order.id });
    emitOrderStatusChange(order.id, 'CONFIRMED');
  }
  res.json({ success: true, message: 'KOT queued for printing', job });
}

async function printReceipt(req, res) {
  const order = await orderModel.getOrderById(req.params.orderId);
  if (!order) return res.status(404).json({ success: false, error: 'Order not found' });

  const [customerRows] = await pool.query(
    'SELECT mobileEncrypted FROM customers WHERE id = :id',
    { id: order.customerId }
  );
  const mobile = customerRows[0]
    ? customerModel.decryptForDisplay(customerRows[0].mobileEncrypted)
    : 'N/A';

  const job = await printJobModel.enqueue(order.id, 'RECEIPT', buildReceiptPayload(order, mobile));
  await orderModel.markReceiptPrinted(order.id);
  res.json({ success: true, message: 'Receipt queued for printing', job });
}

async function createCategory(req, res) {
  const id = await menuModel.createCategory(req.body);
  res.status(201).json({ success: true, id });
}

async function updateCategory(req, res) {
  await menuModel.updateCategory(Number(req.params.categoryId), req.body);
  res.json({ success: true });
}

async function createItem(req, res) {
  const id = await menuModel.createItem(req.body);
  res.status(201).json({ success: true, id });
}

async function updateItem(req, res) {
  await menuModel.updateItem(Number(req.params.itemId), req.body);
  res.json({ success: true });
}

async function setItemAvailability(req, res) {
  const itemId = Number(req.params.itemId);
  const { available } = req.body;
  const item = await menuModel.setItemAvailability(itemId, Boolean(available));
  if (!item) return res.status(404).json({ success: false, error: 'Item not found' });

  if (item.available) emitItemAvailable({ itemId: item.id });
  else emitItemUnavailable({ itemId: item.id, name: item.name });

  res.json({ success: true, item });
}

// Shared by both whole-table settle and per-guest settle — bills whatever
// order set it's handed and queues the print job for it.
async function printFinalBill(session, fullOrders) {
  const lastOrder = fullOrders[fullOrders.length - 1];
  const [customerRows] = await pool.query(
    'SELECT mobileEncrypted FROM customers WHERE id = :id',
    { id: lastOrder.customerId }
  );
  const mobile = customerRows[0] ? customerModel.decryptForDisplay(customerRows[0].mobileEncrypted) : 'N/A';

  return printJobModel.enqueue(
    lastOrder.id,
    'FINAL_BILL',
    buildFinalBillPayload(session, fullOrders, mobile)
  );
}

const BAD_SPLIT = 'The cash part must be more than zero and less than the bill';

// Settles one guest's orders at a shared table without closing it for whoever
// else is still sitting there. The table only actually clears once every
// guest currently at it has been settled this way.
async function settleGuest(req, res) {
  const { sessionId } = req.params;
  const customerId = Number(req.body.customerId);

  // Locks the session row for the whole check-then-write sequence below, so
  // two near-simultaneous settle taps on the same guest (two staff, or a
  // double-tap) can't both pass the "anything still unpaid?" check before
  // either write lands — the second one blocks here until the first commits,
  // then re-reads and correctly sees nothing left to settle.
  const conn = await pool.getConnection();
  let session, sessionOrders, guestOrders, displayName, tableClosed;
  try {
    await conn.beginTransaction();

    session = await sessionModel.lockSessionForUpdate(sessionId, conn);
    if (!session) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Session not found' });
    }
    if (session.status !== 'OPEN') {
      await conn.rollback();
      return res.status(400).json({ success: false, error: 'This table has already been cleared' });
    }

    // Identity is the customer record (keyed on mobile number), not the typed name —
    // two different guests can type the same name, and the same guest re-ordering
    // should land back on their own running bill regardless of how they spell it this time.
    sessionOrders = await sessionModel.getOrdersForSession(sessionId, conn);
    guestOrders = sessionOrders.filter(
      (o) => o.customerId === customerId && o.status !== 'CANCELLED' && !o.paidAt
    );

    if (guestOrders.length === 0) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: 'No unpaid orders found for that guest' });
    }

    // Oldest order's name is what the bill and error messages show — matches how
    // the ledger displays the group, so it doesn't shift if they re-typed their
    // name slightly differently on a later round.
    displayName = guestOrders[0].customerName;

    const unserved = guestOrders.filter((o) => o.status === 'CONFIRMED' || o.status === 'READY');
    if (unserved.length > 0) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        error: `${unserved.length} order(s) for ${displayName} still need to be served before settling: ${unserved.map((o) => o.id).join(', ')}`,
      });
    }

    // The amount on the staff member's screen is what they collected. If another
    // order joined the bill since, recording it as paid would be wrong.
    const { amount, paymentMethod, cashAmount } = req.body;
    const due = billTotal(guestOrders);
    if (amount !== undefined && Math.round(amount * 100) !== Math.round(due * 100)) {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        error: `This bill has changed and is now ₹${due.toFixed(2)}. Check it and settle again.`,
      });
    }

    const { error } = await orderModel.markPaid(
      guestOrders,
      { paymentMethod, cashAmount, staffId: req.admin.id },
      conn
    );
    if (error) {
      await conn.rollback();
      return res.status(400).json({ success: false, error: BAD_SPLIT });
    }

    // Anyone at the table besides this guest, still unpaid and not cancelled?
    const settledIds = new Set(guestOrders.map((o) => o.id));
    const stillOwing = sessionOrders.some(
      (o) => !settledIds.has(o.id) && o.status !== 'CANCELLED' && !o.paidAt
    );

    tableClosed = false;
    if (!stillOwing) {
      session = await sessionModel.closeSession(sessionId, null, conn);
      tableClosed = true;
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const fullOrders = await Promise.all(guestOrders.map((o) => orderModel.getOrderById(o.id)));
  const printJob = await printFinalBill(session, fullOrders);
  if (tableClosed) emitSessionClosed(session);

  res.json({
    success: true,
    printJob,
    tableClosed,
    settled: {
      customerId,
      customerName: displayName,
      orderIds: guestOrders.map((o) => o.id),
      grandTotal: fullOrders.reduce((sum, o) => sum + Number(o.grandTotal), 0),
    },
  });
}

// A table's session and orders, for the ledger panels.
async function getSession(req, res) {
  const session = await sessionModel.getSessionById(req.params.sessionId);
  if (!session) return res.status(404).json({ success: false, error: 'Session not found' });
  const orders = await sessionModel.getOrdersForSession(session.id);
  res.json({
    success: true,
    session,
    orders: orders.map(staffOrder),
  });
}

async function closeSession(req, res) {
  const { sessionId } = req.params;
  const { notes, paymentMethod, cashAmount } = req.body;

  // Same lock-then-recheck as settleGuest — otherwise two near-simultaneous
  // close taps on the same table both pass the "anything unserved?" check
  // and each generates its own final-bill print job.
  const conn = await pool.getConnection();
  let session, billableOrders;
  try {
    await conn.beginTransaction();

    session = await sessionModel.lockSessionForUpdate(sessionId, conn);
    if (!session) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Session not found' });
    }
    if (session.status !== 'OPEN') {
      await conn.rollback();
      return res.status(400).json({ success: false, error: 'This table has already been cleared' });
    }

    const sessionOrders = await sessionModel.getOrdersForSession(sessionId, conn);
    const unserved = sessionOrders.filter((o) => o.status === 'CONFIRMED' || o.status === 'READY');
    if (unserved.length > 0) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        error: `${unserved.length} order(s) still need to be served before this table can be settled: ${unserved.map((o) => o.id).join(', ')}`,
      });
    }

    // Cancelled orders were already unwound from the session total — keep them off the bill.
    billableOrders = sessionOrders.filter((o) => o.status !== 'CANCELLED');

    const unpaid = billableOrders.filter((o) => !o.paidAt);
    if (unpaid.length > 0) {
      if (!paymentMethod) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: 'Choose cash or UPI' });
      }
      const { error } = await orderModel.markPaid(
        unpaid,
        { paymentMethod, cashAmount, staffId: req.admin.id },
        conn
      );
      if (error) {
        await conn.rollback();
        return res.status(400).json({ success: false, error: BAD_SPLIT });
      }
    }

    session = await sessionModel.closeSession(sessionId, notes, conn);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const fullOrders = await Promise.all(billableOrders.map((o) => orderModel.getOrderById(o.id)));
  let printJob = null;
  if (fullOrders.length > 0) {
    printJob = await printFinalBill(session, fullOrders);
  }
  emitSessionClosed(session);

  res.json({
    success: true,
    printJob,
    finalBill: {
      sessionId,
      tableId: session.tableId,
      orders: billableOrders.map((o) => ({ orderId: o.id, grandTotal: o.grandTotal, createdAt: o.createdAt })),
      totalAmount: session.totalAmount,
      totalTax: session.totalTax,
    },
  });
}

// Staff has seen the "call server" alert and is heading to the table — clears
// the blinking indicator on both the owner and floor dashboards.
async function acknowledgeCall(req, res) {
  const session = await sessionModel.acknowledgeServerCall(req.params.sessionId);
  if (!session) return res.status(404).json({ success: false, error: 'Session not found' });
  res.json({ success: true, session });
}

// Day book for the owner: the day's takings plus every table visit behind them.
async function getDayHistory(req, res) {
  const date = req.query.date || null;
  const [summary, orders] = await Promise.all([
    ledgerModel.getDaySummary(date),
    ledgerModel.getDayOrders(date),
  ]);

  const cashCheck = await cashCountModel.getCashCheck(summary.date, summary.payments.cash);

  // Group the flat order rows into the table visits they belonged to.
  const visits = new Map();
  for (const o of orders) {
    if (!visits.has(o.sessionId)) {
      visits.set(o.sessionId, {
        sessionId: o.sessionId,
        tableId: o.tableId,
        sessionStatus: o.sessionStatus,
        openedAt: o.openedAt,
        closedAt: o.closedAt,
        guest: o.customerName,
        total: 0,
        orders: [],
      });
    }
    const visit = visits.get(o.sessionId);
    visit.orders.push({
      id: o.id,
      status: o.status,
      customerName: o.customerName,
      subtotal: Number(o.subtotal),
      taxTotal: Number(o.taxTotal),
      grandTotal: Number(o.grandTotal),
      createdAt: o.createdAt,
      paidAt: o.paidAt,
      customerId: o.customerId,
      paymentMethod: o.paymentMethod,
      cashPaid: o.cashPaid,
      settledByName: o.settledByName,
      cancelReason: o.cancelReason,
      cancelledByName: o.cancelledByName,
      correctedByName: o.correctedByName,
    });
    if (o.status !== 'CANCELLED') visit.total += Number(o.grandTotal);
  }

  res.json({
    success: true,
    date: summary.date,
    summary,
    cashCheck,
    cancelledCount: orders.filter((o) => o.status === 'CANCELLED').length,
    visits: [...visits.values()],
  });
}

// Same day book, as a downloadable PDF statement.
async function exportDayStatement(req, res) {
  const date = req.query.date || null;
  const [summary, orders] = await Promise.all([
    ledgerModel.getDaySummary(date),
    ledgerModel.getDayOrders(date),
  ]);

  const cashCheck = await cashCountModel.getCashCheck(summary.date, summary.payments.cash);

  const doc = buildDayStatement({ date: summary.date, summary, orders, cashCheck });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="sales-statement-${summary.date}.pdf"`);
  doc.pipe(res);
  doc.end();
}

async function recordCashCount(req, res) {
  const { date, openingCash, countedCash } = req.body;
  const takenOut = req.body.takenOut || 0;
  const notes = req.body.notes || null;
  if (takenOut > 0 && !notes) {
    return res.status(400).json({ success: false, error: 'Write what the cash was taken out for' });
  }
  const saved = await cashCountModel.recordCount({
    date, openingCash, takenOut, countedCash, notes, staffId: req.admin.id,
  });
  if (!saved) {
    return res.status(400).json({ success: false, error: 'That day has not started yet' });
  }
  res.status(201).json({ success: true });
}

async function getDailySummary(req, res) {
  const date = req.query.date;
  const summary = await ledgerModel.getDaySummary(date);
  res.json({ success: true, ...summary });
}

const MOVE_ERRORS = {
  NOT_FOUND: [404, 'Order not found'],
  CANCELLED: [409, 'That order was cancelled'],
  ALREADY_SERVED: [409, 'That order has already been served'],
};

function refuseMove(res, error) {
  const [status, message] = MOVE_ERRORS[error];
  return res.status(status).json({ success: false, error: message });
}

async function completeOrder(req, res) {
  const { order, error } = await orderModel.completeOrder(req.params.orderId);
  if (error) return refuseMove(res, error);
  emitOrderStatusChange(order.id, 'COMPLETED');
  res.json({ success: true, order: staffOrder(order) });
}

const CANCEL_ERRORS = {
  NOT_FOUND: [404, 'Order not found'],
  ALREADY_CANCELLED: [400, 'That order is already cancelled'],
  ALREADY_SERVED: [400, 'That order has already been served and cannot be cancelled'],
};

async function cancelOrder(req, res) {
  const result = await orderModel.cancelOrder(req.params.orderId, {
    reason: req.body.reason,
    staffId: req.admin.id,
  });
  if (result.error) {
    const [status, message] = CANCEL_ERRORS[result.error];
    return res.status(status).json({ success: false, error: message });
  }
  emitOrderStatusChange(result.order.id, 'CANCELLED');
  res.json({ success: true, order: staffOrder(result.order) });
}

async function correctPaymentMethod(req, res) {
  const { order, error } = await orderModel.correctPaymentMethod(req.params.orderId, {
    paymentMethod: req.body.paymentMethod,
    cashAmount: req.body.cashAmount,
    staffId: req.admin.id,
  });
  if (error === 'NOT_FOUND') return refuseMove(res, error);
  if (error === 'BAD_SPLIT') return res.status(400).json({ success: false, error: BAD_SPLIT });
  if (error) return res.status(409).json({ success: false, error: 'That bill has not been paid yet' });
  res.json({ success: true, order: staffOrder(order) });
}

// Consumed by the kitchen display screen (client /kitchen).
async function getKitchenQueue(req, res) {
  const orders = await orderModel.getKitchenQueue();
  res.json({ success: true, orders: orders.map(kitchenTicket) });
}

async function markOrderReady(req, res) {
  const { order, error } = await orderModel.markReady(req.params.orderId);
  if (error) return refuseMove(res, error);
  emitOrderStatusChange(order.id, 'READY');
  res.json({ success: true, order: kitchenTicket(order) });
}

// Consumed by the local print-agent (server/print-agent), not the browser dashboard.
async function getPendingPrintJobs(req, res) {
  const jobs = await printJobModel.getPending();
  res.json({ success: true, jobs });
}

async function completePrintJob(req, res) {
  const { id } = req.params;
  const { status, errorMessage } = req.body;
  if (status === 'FAILED') {
    await printJobModel.markFailed(id, errorMessage);
  } else {
    await printJobModel.markPrinted(id);
  }
  res.json({ success: true });
}

async function sendTestAlert(req, res) {
  const problem = await alerts.sendTest();
  if (problem) return res.status(502).json({ success: false, error: problem });
  res.json({ success: true });
}

module.exports = {
  getFullMenu,
  getOrderDetail,
  getDashboard,
  createCategory,
  updateCategory,
  createItem,
  updateItem,
  printKot,
  printReceipt,
  setItemAvailability,
  getSession,
  closeSession,
  settleGuest,
  acknowledgeCall,
  getDailySummary,
  recordCashCount,
  getDayHistory,
  exportDayStatement,
  completeOrder,
  cancelOrder,
  correctPaymentMethod,
  getKitchenQueue,
  markOrderReady,
  getPendingPrintJobs,
  completePrintJob,
  sendTestAlert,
};
