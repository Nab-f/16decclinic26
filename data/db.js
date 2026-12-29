const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const defaultDbPath = process.env.VERCEL === "1"
  ? path.join("/tmp", "lakeside-medical-clinic.db")
    : path.join(__dirname, "lakeside.db");
const dbPath = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : defaultDbPath;

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`
  CREATE TABLE IF NOT EXISTS booking_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
          specialty TEXT NOT NULL,
              appointmentDate TEXT NOT NULL,
                  appointmentTime TEXT NOT NULL,
                      patientName TEXT NOT NULL,
                          patientPhone TEXT NOT NULL,
                              patientEmail TEXT NOT NULL,
                                  paymentMethod TEXT NOT NULL CHECK (paymentMethod IN ('stripe', 'clinic')),
                                      paymentStatus TEXT NOT NULL,
                                          bookingStatus TEXT NOT NULL,
                                              amountMinor INTEGER NOT NULL CHECK (amountMinor > 0),
                                                  currency TEXT NOT NULL DEFAULT 'aed',
                                                      stripeSessionId TEXT UNIQUE,
                                                          cancelToken TEXT NOT NULL UNIQUE,
                                                              createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                                                                  updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                                                                    );
                                                                      CREATE INDEX IF NOT EXISTS booking_requests_createdAt_idx
                                                                          ON booking_requests (createdAt DESC);
                                                                          `);

module.exports = db;
