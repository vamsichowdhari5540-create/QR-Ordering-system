// The access token is the customer's own credential for their order page.
// Staff are identified by their login, so nothing sent to them includes it.
function staffOrder({ accessToken, ...order }) {
  return order;
}

// What the guest who placed an order may see: nothing about which staff member
// handled it, or the reason staff wrote down for cancelling it.
function customerOrder({
  settledBy,
  cancelledBy,
  cancelReason,
  paymentCorrectedBy,
  paymentCorrectedAt,
  ...order
}) {
  return order;
}

// What the kitchen needs to cook an order: no guest or bill details.
function kitchenTicket(order) {
  return {
    id: order.id,
    tableId: order.tableId,
    status: order.status,
    createdAt: order.createdAt,
    items: order.items.map((item) => ({
      id: item.id,
      itemName: item.itemName,
      quantity: item.quantity,
      variantName: item.variantName,
      selectedModifiers: item.selectedModifiers,
      specialNotes: item.specialNotes,
    })),
  };
}

module.exports = { staffOrder, customerOrder, kitchenTicket };
