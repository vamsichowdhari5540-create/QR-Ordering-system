const paise = (amount) => Math.round(Number(amount) * 100);
const total = (orders) => orders.reduce((sum, o) => sum + paise(o.grandTotal), 0);

const billTotal = (orders) => total(orders) / 100;

// Says how each order on a bill was paid. For a split, the cash covers the
// orders one after another, so at most one is part cash and part UPI, and the
// parts always add up to the bill. Returns null if the cash isn't a real part of it.
function allocatePayment(orders, { paymentMethod, cashAmount }) {
  if (paymentMethod !== 'SPLIT') {
    return orders.map(({ id }) => ({ id, paymentMethod, cashPaid: null }));
  }
  let cashLeft = paise(cashAmount);
  if (!(cashLeft > 0 && cashLeft < total(orders))) return null;

  return orders.map((order) => {
    const cash = Math.min(cashLeft, paise(order.grandTotal));
    cashLeft -= cash;
    if (cash === paise(order.grandTotal)) return { id: order.id, paymentMethod: 'CASH', cashPaid: null };
    if (cash === 0) return { id: order.id, paymentMethod: 'UPI', cashPaid: null };
    return { id: order.id, paymentMethod: 'SPLIT', cashPaid: cash / 100 };
  });
}

module.exports = { allocatePayment, billTotal };
