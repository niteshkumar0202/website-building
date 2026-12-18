PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS customers (
    customer_id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone_e164 TEXT NOT NULL UNIQUE,
    email TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS vehicles (
    vehicle_id INTEGER PRIMARY KEY AUTOINCREMENT,
    registration_number TEXT NOT NULL UNIQUE,
    make_model TEXT NOT NULL,
    segment TEXT NOT NULL CHECK (segment IN ('sedan','suv','ev','auto','other')),
    fuel_type TEXT NOT NULL CHECK (fuel_type IN ('petrol','diesel','cng','electric','hybrid','other')),
    seats INTEGER NOT NULL DEFAULT 4 CHECK (seats > 0),
    permit_number TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS drivers (
    driver_id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone_e164 TEXT NOT NULL UNIQUE,
    license_number TEXT NOT NULL UNIQUE,
    license_expiry TEXT,
    vehicle_id INTEGER REFERENCES vehicles(vehicle_id) ON DELETE SET NULL,
    employment_type TEXT NOT NULL DEFAULT 'staff' CHECK (employment_type IN ('staff','contract','owner_driver')),
    status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('offline','available','on_trip','inactive')),
    free_trial_eligible INTEGER NOT NULL DEFAULT 0 CHECK (free_trial_eligible IN (0,1)),
    free_trial_started_at TEXT,
    free_trial_ends_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS driver_interest_leads (
    lead_id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone_e164 TEXT NOT NULL UNIQUE,
    vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('sedan','suv','ev','auto','other')),
    vehicle_status TEXT NOT NULL CHECK (vehicle_status IN ('own','attached','looking')),
    area TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','invited','closed')),
    privacy_consent_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_driver_interest_status ON driver_interest_leads(status, created_at DESC);

CREATE TABLE IF NOT EXISTS bookings (
    booking_id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_ref TEXT NOT NULL UNIQUE,
    customer_id INTEGER NOT NULL REFERENCES customers(customer_id) ON DELETE RESTRICT,
    driver_id INTEGER REFERENCES drivers(driver_id) ON DELETE SET NULL,
    vehicle_id INTEGER REFERENCES vehicles(vehicle_id) ON DELETE SET NULL,
    pickup_text TEXT NOT NULL,
    dropoff_text TEXT NOT NULL,
    pickup_lat REAL,
    pickup_lon REAL,
    dropoff_lat REAL,
    dropoff_lon REAL,
    pickup_zone TEXT,
    dropoff_zone TEXT,
    route_provider TEXT,
    trip_type TEXT NOT NULL CHECK (trip_type IN ('local','airport','outstation')),
    cab_type TEXT NOT NULL CHECK (cab_type IN ('sedan','suv','ev','auto','other')),
    scheduled_at TEXT NOT NULL,
    return_at TEXT,
    estimated_distance_km REAL CHECK (estimated_distance_km IS NULL OR estimated_distance_km >= 0),
    estimated_fare_inr INTEGER CHECK (estimated_fare_inr IS NULL OR estimated_fare_inr >= 0),
    final_fare_inr INTEGER CHECK (final_fare_inr IS NULL OR final_fare_inr >= 0),
    status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','driver_assigned','in_progress','completed','cancelled')),
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','authorized','paid','refunded')),
    customer_note TEXT,
    privacy_consent_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);


CREATE TABLE IF NOT EXISTS booking_events (
    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_booking_events_booking ON booking_events(booking_id, created_at);

CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_driver ON bookings(driver_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_bookings_status_time ON bookings(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_drivers_status ON drivers(status, is_active);
