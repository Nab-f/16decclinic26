const express = require("express");
const bookingService = require("../services/bookingService");

const router = express.Router();
const specialties = ["General Physician", "ENT", "Dentist", "Cardiologist"];
const consultationAmountMinor = 10000;

function getToday() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function stripeIsConfigured() {
  const key = process.env.STRIPE_SECRET_KEY;
  return typeof key === "string"
    && key.startsWith("sk_test_")
    && (process.env.NODE_ENV !== "production" || Boolean(process.env.PUBLIC_BASE_URL));
}

function renderBooking(res, options = {}) {
  const {
    formData = {},
    errors = [],
    result = null,
    notice = "",
    status = 200,
  } = options;

  return res.status(status).render("booking", {
    formData,
    errors,
    result,
    notice,
    specialties,
    today: getToday(),
    stripeReady: stripeIsConfigured(),
  });
}

function readFormData(body) {
  const stringValue = (value) => typeof value === "string" ? value.trim() : "";
  return {
    patientName: stringValue(body.patientName),
    patientPhone: stringValue(body.patientPhone),
    patientEmail: stringValue(body.patientEmail),
    specialty: stringValue(body.specialty),
    appointmentDate: stringValue(body.appointmentDate),
    appointmentTime: stringValue(body.appointmentTime),
    paymentMethod: stringValue(body.paymentMethod),
  };
}

function validateForm(formData) {
  const errors = [];

  if (formData.patientName.length < 2 || formData.patientName.length > 80) {
    errors.push("Enter your name (2 to 80 characters).");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.patientEmail)) {
    errors.push("Enter a valid email address.");
  }

  const phoneDigits = formData.patientPhone.replace(/\D/g, "");
  if (!/^[+()\d\s-]+$/.test(formData.patientPhone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    errors.push("Enter a valid phone number.");
  }
  if (!specialties.includes(formData.specialty)) {
    errors.push("Choose one of the listed specialties.");
  }
  if (!["stripe", "clinic"].includes(formData.paymentMethod)) {
    errors.push("Choose an available payment method.");
  }

  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(formData.appointmentDate);
  if (!dateParts) {
    errors.push("Choose a valid appointment date.");
  } else {
    const [, year, month, day] = dateParts.map(Number);
    const selectedDate = new Date(year, month - 1, day);
    const validDate = selectedDate.getFullYear() === year
      && selectedDate.getMonth() === month - 1
      && selectedDate.getDate() === day;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (!validDate || selectedDate < today) {
      errors.push("Choose a date that is today or later.");
    } else if (selectedDate.getDay() === 0) {
      errors.push("Appointments are not available on Sundays.");
    }
  }

  const timeParts = /^([01]\d|2[01]):(00|30)$/.exec(formData.appointmentTime);
  if (!timeParts || Number(timeParts[1]) < 9 || Number(timeParts[1]) > 21
      || (Number(timeParts[1]) === 21 && Number(timeParts[2]) !== 0)) {
    errors.push("Choose a time between 9:00am and 9:00pm in 30-minute steps.");
  }

  return errors;
}

function getBookingResult(booking) {
  return {
    id: booking.id,
    specialty: booking.specialty,
    appointmentDate: booking.appointmentDate,
    appointmentTime: booking.appointmentTime,
    paymentMethod: booking.paymentMethod,
    paymentStatus: booking.paymentStatus,
    bookingStatus: booking.bookingStatus,
    amount: `AED ${(booking.amountMinor / 100).toFixed(2)}`,
  };
}

async function stripeRequest(endpoint, options = {}) {
  const response = await fetch(`https://api.stripe.com/v1/${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      ...(options.headers || {}),
    },
  });

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Stripe returned an invalid response.");
  }

  if (!response.ok) {
    throw new Error(`Stripe returned HTTP ${response.status}.`);
  }
  return payload;
}

async function createCheckoutSession(booking) {
  const baseUrl = (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3000}`)
    .replace(/\/+$/, "");
  const params = new URLSearchParams({
    mode: "payment",
    success_url: `${baseUrl}/booking/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/booking/cancel?token=${encodeURIComponent(booking.cancelToken)}`,
    client_reference_id: String(booking.id),
    customer_email: booking.patientEmail,
    "metadata[booking_id]": String(booking.id),
    "line_items[0][price_data][currency]": "aed",
    "line_items[0][price_data][unit_amount]": String(booking.amountMinor),
    "line_items[0][price_data][product_data][name]": "Lakeside Medical Clinic consultation",
    "line_items[0][quantity]": "1",
  });
  const session = await stripeRequest("checkout/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  if (typeof session.id !== "string" || typeof session.url !== "string") {
    throw new Error("Stripe did not return a checkout URL.");
  }
  return session;
}

router.get("/", (req, res) => renderBooking(res));

router.get("/success", async (req, res) => {
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "";
  if (!stripeIsConfigured() || !/^cs_test_[A-Za-z0-9_]+$/.test(sessionId)) {
    return renderBooking(res, {
      errors: ["We could not verify this payment. Please contact the clinic before trying again."],
      status: 400,
    });
  }

  try {
    const session = await stripeRequest(`checkout/sessions/${encodeURIComponent(sessionId)}`);
    const bookingId = Number(session.client_reference_id);
    const booking = Number.isSafeInteger(bookingId) ? bookingService.getBookingById(bookingId) : null;

    if (!booking
        || booking.stripeSessionId !== session.id
        || session.payment_status !== "paid"
        || session.amount_total !== booking.amountMinor
        || session.currency !== booking.currency) {
      return renderBooking(res, {
        errors: ["The payment is not complete yet. If you were charged, please contact the clinic."],
        status: 409,
      });
    }

    bookingService.setPaymentStatus(booking.id, "paid", "awaiting_confirmation");
    const updatedBooking = bookingService.getBookingById(booking.id);
    return renderBooking(res, { result: getBookingResult(updatedBooking) });
  } catch (error) {
    console.error("Could not verify Stripe Checkout:", error.message);
    return renderBooking(res, {
      errors: ["We could not verify the payment right now. Please contact the clinic before trying again."],
      status: 502,
    });
  }
});

router.get("/cancel", (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  const booking = token ? bookingService.markPendingBookingCancelled(token) : null;
  return renderBooking(res, {
    notice: booking
      ? "Checkout was canceled; no payment was taken. Your request was saved as canceled."
      : "Checkout was canceled. No payment was taken; you can try again or choose to pay at the clinic.",
  });
});

router.post("/", async (req, res) => {
  const formData = readFormData(req.body);
  const errors = validateForm(formData);
  if (errors.length > 0) {
    return renderBooking(res, { formData, errors, status: 400 });
  }

  if (formData.paymentMethod === "stripe" && !stripeIsConfigured()) {
    return renderBooking(res, {
      formData,
      errors: ["Online checkout is not configured. Set a Stripe test secret key, or choose pay at the clinic."],
      status: 503,
    });
  }

  const booking = bookingService.createBooking(formData, formData.paymentMethod, consultationAmountMinor);

  if (formData.paymentMethod === "clinic") {
    return renderBooking(res, { result: getBookingResult(booking) });
  }

  try {
    const session = await createCheckoutSession(booking);
    bookingService.setStripeSessionId(booking.id, session.id);
    return res.redirect(303, session.url);
  } catch (error) {
    bookingService.setPaymentStatus(booking.id, "failed", "awaiting_payment");
    console.error("Could not start Stripe Checkout:", error.message);
    return renderBooking(res, {
      formData,
      errors: ["Secure checkout could not be started. Please try again or choose to pay at the clinic."],
      status: 502,
    });
  }
});

module.exports = router;
