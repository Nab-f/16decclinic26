const { randomUUID } = require("node:crypto");
const db = require("../data/db");

const insertBooking = db.prepare(`
  INSERT INTO booking_requests (
    specialty, appointmentDate, appointmentTime,
    patientName, patientPhone, patientEmail,
    paymentMethod, paymentStatus, bookingStatus,
    amountMinor, currency, cancelToken
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aed', ?)
`);
const selectById = db.prepare("SELECT * FROM booking_requests WHERE id = ?");
const selectByStripeSession = db.prepare("SELECT * FROM booking_requests WHERE stripeSessionId = ?");
const selectByCancelToken = db.prepare("SELECT * FROM booking_requests WHERE cancelToken = ?");
const attachStripeSession = db.prepare(`
  UPDATE booking_requests
  SET stripeSessionId = ?, updatedAt = CURRENT_TIMESTAMP
  WHERE id = ? AND paymentMethod = 'stripe' AND paymentStatus = 'pending'
`);
const updatePaymentStatus = db.prepare(`
  UPDATE booking_requests
  SET paymentStatus = ?, bookingStatus = ?, updatedAt = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const cancelPendingBooking = db.prepare(`
  UPDATE booking_requests
  SET paymentStatus = 'cancelled', bookingStatus = 'payment_cancelled',
      updatedAt = CURRENT_TIMESTAMP
  WHERE cancelToken = ? AND paymentStatus = 'pending'
`);

function getBookingById(id) {
  return selectById.get(id) || null;
}

function createBooking(formData, paymentMethod, amountMinor) {
  const cancelToken = randomUUID();
  const result = insertBooking.run(
    formData.specialty,
    formData.appointmentDate,
    formData.appointmentTime,
    formData.patientName,
    formData.patientPhone,
    formData.patientEmail,
    paymentMethod,
    paymentMethod === "clinic" ? "pay_at_clinic" : "pending",
    paymentMethod === "clinic" ? "awaiting_confirmation" : "awaiting_payment",
    amountMinor,
    cancelToken,
  );
  return getBookingById(Number(result.lastInsertRowid));
}

function setStripeSessionId(id, sessionId) {
  const result = attachStripeSession.run(sessionId, id);
  if (Number(result.changes) !== 1) {
    throw new Error(`Could not attach Stripe session to booking ${id}.`);
  }
}

function getBookingByStripeSession(sessionId) {
  return selectByStripeSession.get(sessionId) || null;
}

function setPaymentStatus(id, paymentStatus, bookingStatus) {
  const result = updatePaymentStatus.run(paymentStatus, bookingStatus, id);
  if (Number(result.changes) !== 1) {
    throw new Error(`Could not update payment status for booking ${id}.`);
  }
}

function markPendingBookingCancelled(cancelToken) {
  const result = cancelPendingBooking.run(cancelToken);
  if (Number(result.changes) !== 1) {
    return null;
  }
  return selectByCancelToken.get(cancelToken) || null;
}

module.exports = {
  createBooking,
  getBookingById,
  getBookingByStripeSession,
  markPendingBookingCancelled,
  setPaymentStatus,
  setStripeSessionId,
};
