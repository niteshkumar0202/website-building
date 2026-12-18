#!/usr/bin/env python3
"""Small standard-library cab booking web app for local MVP use."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import hashlib, hmac, json, math, os, re, secrets, sqlite3, time
from datetime import datetime, date, time as dt_time, timedelta, timezone
from calendar import monthrange
from zoneinfo import ZoneInfo
from urllib.parse import urlparse, parse_qs
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get("CAB_DB", ROOT / "cab_booking.sqlite"))
PORT = int(os.environ.get("PORT", "8000"))
HOST = os.environ.get("HOST", "127.0.0.1")
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "0") == "1"
ADMIN_PASSWORD = os.environ.get("CAB_ADMIN_PASSWORD", "")
GOOGLE_ROUTES_API_KEY = os.environ.get("GOOGLE_ROUTES_API_KEY", "").strip()
GOOGLE_MAPS_JS_KEY = os.environ.get("GOOGLE_MAPS_JS_KEY", "").strip()
LOCAL_TZ = ZoneInfo("Asia/Kolkata")
FARE_RULES = {"sedan": {"base": 100, "city_per_km": 24, "outstation_per_km": 14}, "suv": {"base": 115, "city_per_km": 28, "outstation_per_km": 19}, "ev": {"base": 100, "city_per_km": 24, "outstation_per_km": 15}}
LOCATION_COORDS = {"Indiranagar": (12.9784,77.6408), "MG Road": (12.9756,77.6066), "Koramangala": (12.9352,77.6245), "Whitefield": (12.9698,77.75), "Electronic City": (12.8399,77.677), "Jayanagar": (12.925,77.5938), "Majestic": (12.9767,77.5713), "Yeshwanthpur": (13.0285,77.5407), "Hebbal": (13.0358,77.597), "Kempegowda International Airport": (13.1986,77.7066), "Mysuru": (12.2958,76.6394), "Coorg": (12.3375,75.8069), "Chennai": (13.0827,80.2707)}
SESSION_SECRET = os.environ.get("CAB_SESSION_SECRET", "")
if not ADMIN_PASSWORD or not SESSION_SECRET:
    raise SystemExit("Set CAB_ADMIN_PASSWORD and CAB_SESSION_SECRET before starting the server.")

SCHEMA = (ROOT / "schema.sql").read_text()
con = sqlite3.connect(DB)
con.executescript(SCHEMA)
booking_columns = {row[1] for row in con.execute("PRAGMA table_info(bookings)")}
for column, declaration in {
    "pickup_lat": "REAL",
    "pickup_lon": "REAL",
    "dropoff_lat": "REAL",
    "dropoff_lon": "REAL",
    "pickup_zone": "TEXT",
    "dropoff_zone": "TEXT",
    "route_provider": "TEXT",
}.items():
    if column not in booking_columns:
        con.execute(f"ALTER TABLE bookings ADD COLUMN {column} {declaration}")
driver_columns = {row[1] for row in con.execute("PRAGMA table_info(drivers)")}
for column, declaration in {
    "access_code_hash": "TEXT",
    "access_code_salt": "TEXT",
    "free_trial_eligible": "INTEGER NOT NULL DEFAULT 0",
    "free_trial_started_at": "TEXT",
    "free_trial_ends_at": "TEXT",
}.items():
    if column not in driver_columns:
        con.execute(f"ALTER TABLE drivers ADD COLUMN {column} {declaration}")
con.close()

ZONE_ORIGIN = (12.9716, 77.5946)
ZONE_RADIUS_M = 600


def connect():
    db = sqlite3.connect(DB, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def booking_window(row):
    start=datetime.fromisoformat(row["scheduled_at"])
    if row["return_at"]:
        end=datetime.combine(date.fromisoformat(row["return_at"]),dt_time.max)
    elif row["trip_type"]=="outstation":
        end=start+timedelta(hours=max(4,float(row["estimated_distance_km"] or 300)/30+1))
    else:
        end=start+timedelta(hours=max(1.5,float(row["estimated_distance_km"] or 12)/25+0.5))
    return start,end


def normalize_point(value):
    try:
        lat, lon = float(value["lat"]), float(value["lon"])
    except (TypeError, ValueError, KeyError, IndexError):
        raise ValueError("Choose a listed place, use device location, or pin a point on the map.")
    if not math.isfinite(lat) or not math.isfinite(lon) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
        raise ValueError("The selected map point is not valid.")
    return (lat, lon)


def resolve_booking_point(data, prefix, label):
    provided = data.get(f"{prefix}_coordinates")
    if provided:
        return normalize_point(provided)
    if label in LOCATION_COORDS:
        return LOCATION_COORDS[label]
    raise ValueError("Choose a listed place, use device location, or pin a point on the map.")


def haversine_km(start, end):
    lat1, lon1 = start
    lat2, lon2 = end
    radians = math.pi / 180
    dlat, dlon = (lat2-lat1)*radians, (lon2-lon1)*radians
    a = math.sin(dlat/2)**2 + math.cos(lat1*radians)*math.cos(lat2*radians)*math.sin(dlon/2)**2
    return 6371 * 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))


def zone_for_point(point):
    if haversine_km(ZONE_ORIGIN, point) > 45:
        return None
    lat, lon = point
    lat0, lon0 = ZONE_ORIGIN
    earth_m = 6371000
    x = earth_m * math.radians(lon-lon0) * math.cos(math.radians(lat0))
    y = earth_m * math.radians(lat-lat0)
    size = ZONE_RADIUS_M
    qf = (math.sqrt(3) / 3 * x - y / 3) / size
    rf = (2 / 3 * y) / size
    xf, zf, yf = qf, rf, -qf-rf
    rx, ry, rz = round(xf), round(yf), round(zf)
    dx, dy, dz = abs(rx-xf), abs(ry-yf), abs(rz-zf)
    if dx > dy and dx > dz:
        rx = -ry-rz
    elif dy > dz:
        ry = -rx-rz
    else:
        rz = -rx-ry
    q, r = rx, rz
    center_x = size * math.sqrt(3) * (q + r / 2)
    center_y = size * 1.5 * r

    def latlon(x_m, y_m):
        return [
            lat0 + math.degrees(y_m / earth_m),
            lon0 + math.degrees(x_m / (earth_m * math.cos(math.radians(lat0))))
        ]

    boundary = []
    for i in range(6):
        angle = math.radians(30 + i * 60)
        boundary.append(latlon(center_x + size * math.cos(angle), center_y + size * math.sin(angle)))
    return {"zone_id": f"BLR-Q{q}-R{r}", "boundary": boundary}


def normalize_departure_time(value):
    if value:
        try:
            departure = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            raise ValueError("Choose a valid pickup date and time.")
        if departure.tzinfo is None:
            departure = departure.replace(tzinfo=LOCAL_TZ)
    else:
        departure = datetime.now(LOCAL_TZ)
    now = datetime.now(LOCAL_TZ)
    if departure < now:
        departure = now
    return departure.astimezone(timezone.utc)


def add_calendar_months(value, months=2):
    month_index = value.year * 12 + value.month - 1 + months
    year, month = divmod(month_index, 12)
    month += 1
    return value.replace(year=year, month=month, day=min(value.day, monthrange(year, month)[1]))


def driver_trial_info(driver):
    started = driver["free_trial_started_at"]
    ends = driver["free_trial_ends_at"]
    if not driver["free_trial_eligible"]:
        status = "not_enrolled"
    elif not started or not ends:
        status = "ready"
    elif datetime.now(LOCAL_TZ) < datetime.fromisoformat(ends):
        status = "active"
    else:
        status = "expired"
    return {"status": status, "started_at": started, "ends_at": ends,
            "service_access": status != "expired"}


def _google_route(start, end, departure):
    payload = json.dumps({
        "origin": {"location": {"latLng": {"latitude": start[0], "longitude": start[1]}}},
        "destination": {"location": {"latLng": {"latitude": end[0], "longitude": end[1]}}},
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_AWARE_OPTIMAL",
        "departureTime": departure.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "trafficModel": "BEST_GUESS",
        "polylineQuality": "OVERVIEW"
    }).encode()
    request = Request(
        "https://routes.googleapis.com/directions/v2:computeRoutes",
        data=payload,
        headers={
            "X-Goog-Api-Key": GOOGLE_ROUTES_API_KEY,
            "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.staticDuration,routes.polyline.encodedPolyline",
            "Content-Type": "application/json"
        },
        method="POST"
    )
    with urlopen(request, timeout=8) as response:
        body = json.loads(response.read(500_000))
    route = body["routes"][0]
    duration_seconds = float(str(route["duration"]).removesuffix("s"))
    static_seconds = float(str(route["staticDuration"]).removesuffix("s"))
    encoded_polyline = route["polyline"]["encodedPolyline"]
    if not encoded_polyline:
        raise ValueError("The routing provider returned no route.")
    arrival = departure + timedelta(seconds=duration_seconds)
    return {
        "distance_km": route["distanceMeters"] / 1000,
        "duration_minutes": duration_seconds / 60,
        "static_duration_minutes": static_seconds / 60,
        "traffic_delay_minutes": max(0, duration_seconds-static_seconds) / 60,
        "departure_time": departure.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "dropoff_time": arrival.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "encoded_polyline": encoded_polyline,
        "routed": True,
        "traffic_aware": True,
        "route_provider": "Google Maps Routes API"
    }


def route_details(start, end, departure_time=None, google_map_ready=False):
    start = normalize_point({"lat": start[0], "lon": start[1]})
    end = normalize_point({"lat": end[0], "lon": end[1]})
    departure = normalize_departure_time(departure_time)
    route = None
    if GOOGLE_ROUTES_API_KEY and GOOGLE_MAPS_JS_KEY and google_map_ready:
        try:
            route = _google_route(start, end, departure)
        except Exception:
            route = None
    if route is None:
        route = {
            "distance_km": max(3, round(haversine_km(start, end) * 1.28, 1)),
            "duration_minutes": None,
            "static_duration_minutes": None,
            "traffic_delay_minutes": None,
            "departure_time": departure.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "dropoff_time": None,
            "encoded_polyline": None,
            "routed": False,
            "traffic_aware": False,
            "route_provider": None
        }
    route["routing_enabled"] = bool(GOOGLE_ROUTES_API_KEY and GOOGLE_MAPS_JS_KEY)
    route["pickup_zone"] = zone_for_point(start)
    route["dropoff_zone"] = zone_for_point(end)
    return route


def is_airport_point(label, point):
    airport = LOCATION_COORDS["Kempegowda International Airport"]
    return "Kempegowda International Airport" in label or haversine_km(airport, point) <= 1.5


def signed_session(expiry):
    payload = str(expiry)
    sig = hmac.new(SESSION_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return payload + "." + sig


def valid_session(cookie):
    try:
        expiry, sig = cookie.split(".", 1)
        expected = hmac.new(SESSION_SECRET.encode(), expiry.encode(), hashlib.sha256).hexdigest()
        return int(expiry) > int(time.time()) and hmac.compare_digest(sig, expected)
    except (ValueError, TypeError):
        return False


DRIVER_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
DRIVER_LOGIN_ATTEMPTS = {}
DRIVER_INTEREST_ATTEMPTS = {}
DRIVER_DUMMY_SALT = hashlib.sha256((SESSION_SECRET + "driver-login").encode()).digest()[:16]


def normalize_driver_code(value):
    return re.sub(r"[\s-]", "", str(value or "")).upper()


def hash_driver_code(code, salt):
    return hashlib.scrypt(code.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


def new_driver_code():
    code = "".join(secrets.choice(DRIVER_CODE_ALPHABET) for _ in range(12))
    salt = secrets.token_bytes(16)
    return code, salt.hex(), hash_driver_code(code, salt).hex()


def signed_driver_session(driver_id, expiry):
    payload = f"{driver_id}.{expiry}"
    signature = hmac.new(SESSION_SECRET.encode(), ("driver:" + payload).encode(), hashlib.sha256).hexdigest()
    return payload + "." + signature


def valid_driver_session(cookie):
    try:
        driver_id, expiry, signature = cookie.split(".", 2)
        payload = f"{driver_id}.{expiry}"
        expected = hmac.new(SESSION_SECRET.encode(), ("driver:" + payload).encode(), hashlib.sha256).hexdigest()
        if not driver_id.isdigit() or int(expiry) <= int(time.time()) or not hmac.compare_digest(signature, expected):
            return None
        return int(driver_id)
    except (ValueError, TypeError):
        return None


def allow_driver_login(phone):
    now = time.time()
    first, attempts = DRIVER_LOGIN_ATTEMPTS.get(phone, (now, 0))
    if now - first >= 15 * 60:
        first, attempts = now, 0
    if attempts >= 5:
        DRIVER_LOGIN_ATTEMPTS[phone] = (first, attempts)
        return False
    DRIVER_LOGIN_ATTEMPTS[phone] = (first, attempts + 1)
    return True


def allow_driver_interest(phone):
    now = time.time()
    first, attempts = DRIVER_INTEREST_ATTEMPTS.get(phone, (now, 0))
    if now - first >= 60 * 60:
        first, attempts = now, 0
    if attempts >= 8:
        DRIVER_INTEREST_ATTEMPTS[phone] = (first, attempts)
        return False
    DRIVER_INTEREST_ATTEMPTS[phone] = (first, attempts + 1)
    return True


class Handler(BaseHTTPRequestHandler):
    server_version = "Skyrocket Ride Services/1.0"

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args))

    def send_json(self, status, data, extra_headers=None):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra_headers:
            for k, v in extra_headers.items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(raw)

    def body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 16000: raise ValueError("Request is too large")
        return json.loads(self.rfile.read(length) or b"{}")

    def require_admin(self):
        cookie = self.headers.get("Cookie", "")
        token = next((x.strip().split("=",1)[1] for x in cookie.split(";") if x.strip().startswith("nr_admin=")), "")
        if not valid_session(token):
            self.send_json(401, {"error":"Operator sign-in required"}); return False
        return True

    def driver_id(self):
        cookie = self.headers.get("Cookie", "")
        token = next((x.strip().split("=", 1)[1] for x in cookie.split(";") if x.strip().startswith("nr_driver=")), "")
        return valid_driver_session(token)

    def require_driver(self):
        driver_id = self.driver_id()
        if not driver_id:
            self.send_json(401, {"error": "Driver sign-in required"})
            return None
        with connect() as db:
            active = db.execute("SELECT 1 FROM drivers WHERE driver_id=? AND is_active=1", (driver_id,)).fetchone()
        if not active:
            self.send_json(401, {"error": "Driver sign-in required"})
            return None
        return driver_id

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/health": return self.send_json(200, {"ok":True})
        if path == "/api/map-config":
            return self.send_json(200, {
                "maps_js_key": GOOGLE_MAPS_JS_KEY,
                "traffic_routing_enabled": bool(GOOGLE_ROUTES_API_KEY and GOOGLE_MAPS_JS_KEY),
                "route_provider": "Google Maps Routes API"
            })
        if path == "/.well-known/assetlinks.json":
            return self.serve_file(ROOT / "static" / ".well-known" / "assetlinks.json")
        if path == "/api/driver/profile":
            driver_id = self.require_driver()
            if not driver_id: return
            with connect() as db:
                driver = db.execute("SELECT full_name,free_trial_eligible,free_trial_started_at,free_trial_ends_at FROM drivers WHERE driver_id=?", (driver_id,)).fetchone()
            if not driver: return self.send_json(401, {"error": "Driver sign-in required"})
            return self.send_json(200, {"full_name": driver["full_name"], "trial": driver_trial_info(driver)})
        if path == "/api/driver/assignments":
            driver_id = self.require_driver()
            if not driver_id: return
            with connect() as db:
                rows = db.execute("""SELECT b.booking_id,b.booking_ref,b.pickup_text,b.dropoff_text,
                    b.pickup_lat,b.pickup_lon,b.dropoff_lat,b.dropoff_lon,b.trip_type,b.cab_type,
                    b.scheduled_at,b.return_at,b.customer_note,b.status,
                    c.full_name customer_name,c.phone_e164 customer_phone,
                    v.registration_number,v.make_model
                    FROM bookings b JOIN customers c ON c.customer_id=b.customer_id
                    LEFT JOIN vehicles v ON v.vehicle_id=b.vehicle_id
                    WHERE b.driver_id=? AND b.status IN ('driver_assigned','in_progress')
                    ORDER BY b.scheduled_at ASC LIMIT 100""", (driver_id,)).fetchall()
            return self.send_json(200, [dict(row) for row in rows])
        if path == "/api/admin/bookings":
            if not self.require_admin(): return
            with connect() as db:
                rows = db.execute("""SELECT b.*, c.full_name customer_name, c.phone_e164 customer_phone,
                    d.full_name driver_name, d.phone_e164 driver_phone, v.registration_number, v.make_model
                    FROM bookings b JOIN customers c ON c.customer_id=b.customer_id
                    LEFT JOIN drivers d ON d.driver_id=b.driver_id LEFT JOIN vehicles v ON v.vehicle_id=b.vehicle_id
                    ORDER BY b.created_at DESC LIMIT 300""").fetchall()
            return self.send_json(200, [dict(r) for r in rows])
        if path == "/api/admin/drivers":
            if not self.require_admin(): return
            with connect() as db:
                rows = db.execute("""SELECT d.driver_id,d.full_name,d.phone_e164,d.license_number,d.license_expiry,
                    d.vehicle_id,d.employment_type,d.status,d.created_at,d.is_active,
                    d.free_trial_eligible,d.free_trial_started_at,d.free_trial_ends_at,
                    CASE WHEN d.access_code_hash IS NULL THEN 0 ELSE 1 END AS access_configured,
                    v.registration_number, v.make_model, v.segment, v.fuel_type
                    FROM drivers d LEFT JOIN vehicles v ON v.vehicle_id=d.vehicle_id ORDER BY d.created_at DESC""").fetchall()
            drivers = []
            for row in rows:
                driver = dict(row)
                driver["trial"] = driver_trial_info(row)
                drivers.append(driver)
            return self.send_json(200, drivers)
        if path == "/api/admin/driver-leads":
            if not self.require_admin(): return
            with connect() as db:
                rows = db.execute("SELECT lead_id,full_name,phone_e164,vehicle_type,vehicle_status,area,status,created_at,privacy_consent_at FROM driver_interest_leads ORDER BY created_at DESC LIMIT 500").fetchall()
            return self.send_json(200, [dict(row) for row in rows])
        if path == "/api/admin/customers":
            if not self.require_admin(): return
            with connect() as db:
                rows = db.execute("SELECT customer_id,full_name,phone_e164,email,created_at,is_active FROM customers ORDER BY created_at DESC LIMIT 300").fetchall()
            return self.send_json(200, [dict(r) for r in rows])
        if path == "/" or path == "/operator" or path == "/privacy" or path == "/track" or path == "/driver" or path == "/drivers":
            filename = "operator.html" if path == "/operator" else "privacy.html" if path == "/privacy" else "track.html" if path == "/track" else "driver.html" if path == "/driver" else "drivers.html" if path == "/drivers" else "index.html"
            return self.serve_file(ROOT / "static" / filename)
        if path == "/sw.js": return self.serve_file(ROOT / "static" / "sw.js")
        if path == "/manifest.webmanifest": return self.serve_file(ROOT / "static" / "manifest.webmanifest")
        if path == "/driver.webmanifest": return self.serve_file(ROOT / "static" / "driver.webmanifest")
        if path.startswith("/static/"):
            target = (ROOT / "static" / path.removeprefix("/static/")).resolve()
            if ROOT.joinpath("static").resolve() not in target.parents: return self.send_json(404,{"error":"Not found"})
            return self.serve_file(target)
        return self.send_json(404,{"error":"Not found"})

    def serve_file(self, path):
        if not path.is_file(): return self.send_json(404,{"error":"Not found"})
        body = path.read_bytes(); typ = "text/html; charset=utf-8" if path.suffix==".html" else "text/css; charset=utf-8" if path.suffix==".css" else "text/javascript; charset=utf-8" if path.suffix==".js" else "application/manifest+json" if path.name.endswith(".webmanifest") else "application/json; charset=utf-8" if path.name.endswith(".json") else "image/png" if path.suffix==".png" else "image/svg+xml" if path.suffix==".svg" else "application/octet-stream"
        self.send_response(200); self.send_header("Content-Type",typ); self.send_header("Content-Length",str(len(body))); self.send_header("X-Content-Type-Options","nosniff"); self.send_header("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; script-src 'self' https://cdn.jsdelivr.net https://maps.googleapis.com https://maps.gstatic.com; img-src 'self' data: https://cdn.jsdelivr.net https://tile.openstreetmap.org https://*.googleapis.com https://*.gstatic.com; connect-src 'self' https://maps.googleapis.com https://routes.googleapis.com https://*.googleapis.com https://*.gstatic.com; font-src 'self' data: https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"); self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        path = urlparse(self.path).path
        try: data = self.body()
        except Exception as e: return self.send_json(400,{"error":str(e)})
        if path == "/api/driver-interest":
            full_name = str(data.get("full_name", "")).strip()[:100]
            phone = re.sub(r"[\s()\-]", "", str(data.get("phone", "")))
            vehicle_type = str(data.get("vehicle_type", ""))
            vehicle_status = str(data.get("vehicle_status", ""))
            area = str(data.get("area", "")).strip()[:100]
            if not full_name or not re.fullmatch(r"\+?[0-9]{10,15}", phone) or not area:
                return self.send_json(400, {"error": "Enter your name, a valid mobile number and your Bengaluru area."})
            if not allow_driver_interest(phone):
                return self.send_json(429, {"error": "Too many enquiries from this number. Please call 9430357004."})
            if vehicle_type not in ("sedan", "suv", "ev", "auto", "other") or vehicle_status not in ("own", "attached", "looking"):
                return self.send_json(400, {"error": "Choose your cab type and vehicle situation."})
            if data.get("privacy_consent") is not True:
                return self.send_json(400, {"error": "Please agree to the driver enquiry privacy notice."})
            try:
                with connect() as db:
                    db.execute("""INSERT INTO driver_interest_leads(full_name,phone_e164,vehicle_type,vehicle_status,area,privacy_consent_at)
                        VALUES(?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                        ON CONFLICT(phone_e164) DO UPDATE SET full_name=excluded.full_name,vehicle_type=excluded.vehicle_type,
                        vehicle_status=excluded.vehicle_status,area=excluded.area,status='new',privacy_consent_at=excluded.privacy_consent_at""",
                        (full_name, phone, vehicle_type, vehicle_status, area))
                    lead = db.execute("SELECT lead_id FROM driver_interest_leads WHERE phone_e164=?", (phone,)).fetchone()
                return self.send_json(201, {"ok": True, "lead_id": lead["lead_id"], "message": "Thanks. Skyrocket Ride Services will contact you to review the pilot invite."})
            except sqlite3.Error:
                return self.send_json(400, {"error": "We couldn’t save this enquiry. Please call 9430357004."})
        if path == "/api/driver/login":
            phone = re.sub(r"[\s()\-]", "", str(data.get("phone", "")))
            code = normalize_driver_code(data.get("access_code"))
            rate_key = phone[:32] or "missing-phone"
            if not allow_driver_login(rate_key):
                return self.send_json(429, {"error": "Too many sign-in attempts. Wait 15 minutes and try again."})
            if not re.fullmatch(r"\+?[0-9]{10,15}", phone) or not re.fullmatch(r"[2-9A-HJ-NP-Z]{12}", code):
                hash_driver_code(code[:64], DRIVER_DUMMY_SALT)
                return self.send_json(401, {"error": "Phone number or access code is incorrect."})
            with connect() as db:
                driver = db.execute("SELECT driver_id,access_code_hash,access_code_salt FROM drivers WHERE phone_e164=? AND is_active=1", (phone,)).fetchone()
            if not driver or not driver["access_code_hash"] or not driver["access_code_salt"]:
                hash_driver_code(code, DRIVER_DUMMY_SALT)
                return self.send_json(401, {"error": "Phone number or access code is incorrect."})
            try:
                salt = bytes.fromhex(driver["access_code_salt"])
                expected = bytes.fromhex(driver["access_code_hash"])
            except ValueError:
                return self.send_json(401, {"error": "Phone number or access code is incorrect."})
            if not hmac.compare_digest(hash_driver_code(code, salt), expected):
                return self.send_json(401, {"error": "Phone number or access code is incorrect."})
            DRIVER_LOGIN_ATTEMPTS.pop(rate_key, None)
            with connect() as db:
                db.execute("BEGIN IMMEDIATE")
                trial_driver = db.execute("SELECT free_trial_eligible,free_trial_started_at,free_trial_ends_at FROM drivers WHERE driver_id=? AND is_active=1", (driver["driver_id"],)).fetchone()
                if not trial_driver:
                    return self.send_json(401, {"error": "Driver sign-in required"})
                if trial_driver["free_trial_eligible"] and not trial_driver["free_trial_started_at"]:
                    started = datetime.now(LOCAL_TZ)
                    ends = add_calendar_months(started, 2)
                    db.execute("UPDATE drivers SET free_trial_started_at=?,free_trial_ends_at=? WHERE driver_id=? AND free_trial_started_at IS NULL", (started.isoformat(timespec="seconds"), ends.isoformat(timespec="seconds"), driver["driver_id"]))
                    trial_driver = db.execute("SELECT free_trial_eligible,free_trial_started_at,free_trial_ends_at FROM drivers WHERE driver_id=?", (driver["driver_id"],)).fetchone()
                trial = driver_trial_info(trial_driver)
            token = signed_driver_session(driver["driver_id"], int(time.time()) + 12 * 60 * 60)
            cookie = f"nr_driver={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200" + ("; Secure" if COOKIE_SECURE else "")
            return self.send_json(200, {"ok": True, "trial": trial}, {"Set-Cookie": cookie})
        if path == "/api/driver/logout":
            return self.send_json(200, {"ok": True}, {"Set-Cookie": "nr_driver=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" + ("; Secure" if COOKIE_SECURE else "")})
        if path == "/api/route":
            try:
                start = normalize_point(data.get("pickup_coordinates"))
                end = normalize_point(data.get("dropoff_coordinates"))
                if haversine_km(start, end) < 0.05:
                    return self.send_json(400, {"error": "Choose different pickup and drop-off points."})
                route = route_details(start, end, data.get("departure_time"), data.get("google_map_ready") is True)
                return self.send_json(200, route)
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})
        if path == "/api/bookings/track":
            ref = str(data.get("booking_ref", "")).strip().upper()
            phone = re.sub(r"[\s()\-]", "", str(data.get("phone", "")))
            if not ref or not phone:
                return self.send_json(400, {"error": "Enter your booking reference and phone number."})
            with connect() as db:
                row = db.execute("""SELECT b.booking_ref,b.pickup_text,b.dropoff_text,b.trip_type,b.cab_type,b.scheduled_at,b.return_at,
                    b.estimated_distance_km,b.estimated_fare_inr,b.final_fare_inr,b.status,b.created_at,
                    d.full_name driver_name,v.registration_number,v.make_model
                    FROM bookings b JOIN customers c ON c.customer_id=b.customer_id
                    LEFT JOIN drivers d ON d.driver_id=b.driver_id LEFT JOIN vehicles v ON v.vehicle_id=b.vehicle_id
                    WHERE b.booking_ref=? AND c.phone_e164=?""", (ref,phone)).fetchone()
                if not row:
                    return self.send_json(404, {"error": "We couldn’t find that booking. Check the reference and phone number."})
                events = db.execute("SELECT event_type,message,created_at FROM booking_events WHERE booking_id=(SELECT booking_id FROM bookings WHERE booking_ref=?) ORDER BY created_at DESC LIMIT 20", (ref,)).fetchall()
            result=dict(row); result["events"]=[dict(e) for e in events]
            return self.send_json(200,result)
        if path == "/api/bookings":
            required = ["customer_name","phone","pickup","dropoff","trip_type","cab_type","scheduled_at"]
            if any(not str(data.get(k," ")).strip() for k in required): return self.send_json(400,{"error":"Please complete all required booking details."})
            if data.get("privacy_consent") is not True: return self.send_json(400,{"error":"Please accept the privacy notice to submit your ride request."})
            phone = re.sub(r"[\s()\-]", "", str(data["phone"]))
            if not re.fullmatch(r"\+?[0-9]{10,15}", phone): return self.send_json(400,{"error":"Enter a valid phone number with country code if needed."})
            if data["trip_type"] not in ("local","airport","outstation") or data["cab_type"] not in FARE_RULES: return self.send_json(400,{"error":"Invalid ride type or cab type."})
            try:
                pickup_dt=datetime.fromisoformat(str(data["scheduled_at"]).strip())
                if pickup_dt.tzinfo:
                    pickup_dt=pickup_dt.astimezone(LOCAL_TZ).replace(tzinfo=None)
                now=datetime.now(LOCAL_TZ).replace(tzinfo=None)
                if pickup_dt < now: return self.send_json(400,{"error":"Choose a pickup time in the future."})
                return_at=str(data.get("return_at") or "").strip() or None
                if return_at and data["trip_type"]!="outstation": return self.send_json(400,{"error":"Return dates are available for outstation trips."})
                if data["trip_type"]=="outstation" and return_at:
                    return_date=date.fromisoformat(return_at)
                    if return_date <= pickup_dt.date(): return self.send_json(400,{"error":"Return date must be after the pickup date."})
                pickup=str(data["pickup"]).strip()[:200]; dropoff=str(data["dropoff"]).strip()[:200]
                pickup_point=resolve_booking_point(data,"pickup",pickup)
                dropoff_point=resolve_booking_point(data,"dropoff",dropoff)
                if data["trip_type"]=="airport" and not (is_airport_point(pickup,pickup_point) or is_airport_point(dropoff,dropoff_point)):
                    return self.send_json(400,{"error":"Airport trips must start or end at Kempegowda International Airport."})
                if haversine_km(pickup_point,dropoff_point) < 0.05:
                    return self.send_json(400,{"error":"Choose different pickup and destination locations."})
                departure_at=pickup_dt.replace(tzinfo=LOCAL_TZ).isoformat(timespec="seconds")
                route=route_details(pickup_point,dropoff_point,departure_at,data.get("google_map_ready") is True)
                distance=route["distance_km"]
                stored_distance=round(max(3,haversine_km(pickup_point,dropoff_point)*1.28),1) if route["traffic_aware"] else distance
                rules=FARE_RULES[data["cab_type"]]
                if data["trip_type"]=="outstation":
                    billed=max(300, distance*(2 if return_at else 1))
                    fare=round(billed*rules["outstation_per_km"]+400+(250 if data["cab_type"]=="suv" else 120))
                else:
                    fare=round(rules["base"]+max(0,distance-4)*rules["city_per_km"]+(120 if data["trip_type"]=="airport" else 0))
                customer_name=str(data["customer_name"]).strip()[:100]
                if not customer_name or not pickup or not dropoff: return self.send_json(400,{"error":"Please enter valid passenger and route details."})
                with connect() as db:
                    db.execute("INSERT INTO customers(full_name,phone_e164,email) VALUES(?,?,?) ON CONFLICT(phone_e164) DO UPDATE SET full_name=excluded.full_name,email=COALESCE(excluded.email,customers.email),is_active=1", (customer_name,phone,str(data.get("email","")).strip()[:160] or None))
                    customer_id=db.execute("SELECT customer_id FROM customers WHERE phone_e164=?",(phone,)).fetchone()[0]
                    ref="SR-"+secrets.token_hex(8).upper()
                    cur=db.execute("""INSERT INTO bookings(booking_ref,customer_id,pickup_text,dropoff_text,pickup_lat,pickup_lon,dropoff_lat,dropoff_lon,pickup_zone,dropoff_zone,route_provider,trip_type,cab_type,scheduled_at,return_at,estimated_distance_km,estimated_fare_inr,customer_note,privacy_consent_at)
                        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))""",
                        (ref,customer_id,pickup,dropoff,pickup_point[0],pickup_point[1],dropoff_point[0],dropoff_point[1],
                         route["pickup_zone"]["zone_id"] if route["pickup_zone"] else None,
                         route["dropoff_zone"]["zone_id"] if route["dropoff_zone"] else None,route["route_provider"],
                         data["trip_type"],data["cab_type"],pickup_dt.isoformat(timespec="minutes"),return_at,stored_distance,fare,
                         str(data.get("note","")).strip()[:500] or None))
                    db.execute("INSERT INTO booking_events(booking_id,event_type,message) VALUES(?,?,?)",(cur.lastrowid,"requested","Ride request received. The operator will review and confirm it."))
                return self.send_json(201,{"booking_ref":ref,"booking_id":cur.lastrowid,"status":"requested","estimated_fare_inr":fare,"estimated_distance_km":distance,"route_provider":route["route_provider"],"dropoff_time":route["dropoff_time"],"traffic_delay_minutes":route["traffic_delay_minutes"]})
            except (sqlite3.Error,ValueError,OverflowError): return self.send_json(400,{"error":"Could not save booking. Check the details and try again."})
        if path == "/api/admin/login":
            if not hmac.compare_digest(str(data.get("password","")),ADMIN_PASSWORD): return self.send_json(401,{"error":"Password did not match."})
            token=signed_session(int(time.time())+8*60*60)
            return self.send_json(200,{"ok":True},{"Set-Cookie":f"nr_admin={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800" + ("; Secure" if COOKIE_SECURE else "")})
        if path == "/api/admin/logout":
            return self.send_json(200,{"ok":True},{"Set-Cookie":"nr_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"})
        if path == "/api/admin/drivers":
            if not self.require_admin(): return
            try:
                full_name=str(data.get("full_name","")).strip()[:100]
                phone=re.sub(r"[\s()\-]", "", str(data.get("phone","")))
                license_number=str(data.get("license_number","")).strip()[:40]
                registration=str(data.get("registration_number","")).strip().upper()[:20]
                make_model=str(data.get("make_model","")).strip()[:100]
                if not full_name or not license_number or not re.fullmatch(r"\+?[0-9]{10,15}",phone):
                    return self.send_json(400,{"error":"Enter a driver name, valid phone number and licence number."})
                if bool(registration)!=bool(make_model):
                    return self.send_json(400,{"error":"Enter both vehicle registration and make/model, or leave both blank."})
                if data.get("employment_type","staff") not in ("staff","contract","owner_driver"):
                    return self.send_json(400,{"error":"Choose a valid employment type."})
                trial_eligible = data.get("free_trial_eligible") in (True, "true", "1", "on")
                with connect() as db:
                    if registration and make_model:
                        if data.get("segment","sedan") not in ("sedan","suv","ev","auto","other") or data.get("fuel_type","cng") not in ("petrol","diesel","cng","electric","hybrid","other"):
                            return self.send_json(400,{"error":"Choose a valid vehicle segment and fuel type."})
                        db.execute("INSERT INTO vehicles(registration_number,make_model,segment,fuel_type,seats) VALUES(?,?,?,?,?) ON CONFLICT(registration_number) DO NOTHING",(registration,make_model,data.get("segment","sedan"),data.get("fuel_type","cng"),int(data.get("seats",4))))
                        vehicle_id=db.execute("SELECT vehicle_id FROM vehicles WHERE registration_number=?",(registration,)).fetchone()[0]
                        assigned=db.execute("SELECT 1 FROM drivers WHERE vehicle_id=? AND is_active=1 LIMIT 1",(vehicle_id,)).fetchone()
                        if assigned:return self.send_json(409,{"error":"That vehicle is already assigned to another active driver."})
                    else: vehicle_id=None
                    code, salt, code_hash = new_driver_code()
                    cur=db.execute("INSERT INTO drivers(full_name,phone_e164,license_number,license_expiry,vehicle_id,employment_type,status,access_code_hash,access_code_salt,free_trial_eligible) VALUES(?,?,?,?,?,?,?,?,?,?)",(full_name,phone,license_number,data.get("license_expiry") or None,vehicle_id,data.get("employment_type","staff"),"available",code_hash,salt,int(trial_eligible)))
                return self.send_json(201,{"driver_id":cur.lastrowid,"access_code":code})
            except (sqlite3.Error,ValueError,KeyError): return self.send_json(400,{"error":"Could not add driver. Check required fields and unique phone/licence/registration."})
        trial_match = re.fullmatch(r"/api/admin/drivers/(\d+)/trial", path)
        if trial_match:
            if not self.require_admin(): return
            try: driver_id = int(trial_match.group(1))
            except ValueError: return self.send_json(400, {"error": "Driver not found."})
            with connect() as db:
                driver = db.execute("SELECT free_trial_eligible,free_trial_started_at,is_active FROM drivers WHERE driver_id=?", (driver_id,)).fetchone()
                if not driver or not driver["is_active"]: return self.send_json(404, {"error": "Active driver not found."})
                if driver["free_trial_started_at"]: return self.send_json(409, {"error": "This driver has already used the two-month trial."})
                db.execute("UPDATE drivers SET free_trial_eligible=1 WHERE driver_id=?", (driver_id,))
            return self.send_json(200, {"ok": True, "status": "ready"})
        m = re.fullmatch(r"/api/admin/drivers/(\d+)/access-code", path)
        if m:
            if not self.require_admin(): return
            code, salt, code_hash = new_driver_code()
            with connect() as db:
                cur = db.execute("UPDATE drivers SET access_code_hash=?,access_code_salt=? WHERE driver_id=? AND is_active=1", (code_hash,salt,int(m.group(1))))
            if not cur.rowcount: return self.send_json(404,{"error":"Active driver not found."})
            return self.send_json(200,{"ok":True,"access_code":code})
        return self.send_json(404,{"error":"Not found"})

    def do_PATCH(self):
        path=urlparse(self.path).path
        driver_match = re.fullmatch(r"/api/driver/bookings/(\d+)", path)
        if driver_match:
            driver_id = self.require_driver()
            if not driver_id: return
            try: data = self.body()
            except Exception as e: return self.send_json(400,{"error":str(e)})
            if set(data) != {"status"} or data.get("status") not in ("in_progress", "completed"):
                return self.send_json(400,{"error":"Choose a valid ride status."})
            bid = int(driver_match.group(1))
            status = data["status"]
            with connect() as db:
                db.execute("BEGIN IMMEDIATE")
                booking = db.execute("SELECT status FROM bookings WHERE booking_id=? AND driver_id=?",(bid,driver_id)).fetchone()
                if not booking: return self.send_json(404,{"error":"Assigned ride not found."})
                expected = "driver_assigned" if status == "in_progress" else "in_progress"
                if booking["status"] != expected:
                    return self.send_json(409,{"error":f"This ride must be {expected.replace('_',' ')} before it can be updated."})
                db.execute("UPDATE bookings SET status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE booking_id=?",(status,bid))
                message = "Your ride has started." if status == "in_progress" else "Ride completed by driver."
                db.execute("INSERT INTO booking_events(booking_id,event_type,message) VALUES(?,?,?)",(bid,status,message))
                if status == "in_progress":
                    db.execute("UPDATE drivers SET status='on_trip' WHERE driver_id=?",(driver_id,))
                else:
                    active = db.execute("SELECT COUNT(*) FROM bookings WHERE driver_id=? AND booking_id<>? AND status IN ('driver_assigned','in_progress')",(driver_id,bid)).fetchone()[0]
                    if not active: db.execute("UPDATE drivers SET status='available' WHERE driver_id=? AND is_active=1",(driver_id,))
            return self.send_json(200,{"ok":True,"status":status})
        if not self.require_admin(): return
        try: data=self.body()
        except Exception as e: return self.send_json(400,{"error":str(e)})
        m=re.fullmatch(r"/api/admin/bookings/(\d+)",path)
        if m:
            bid=int(m.group(1))
            status=data.get("status"); driver=data.get("driver_id")
            with connect() as db:
                db.execute("BEGIN IMMEDIATE")
                booking=db.execute("SELECT booking_id,status,driver_id,scheduled_at,return_at,estimated_distance_km,trip_type FROM bookings WHERE booking_id=?",(bid,)).fetchone()
                if not booking:return self.send_json(404,{"error":"Booking not found"})
                if "final_fare_inr" in data and status is None and "driver_id" not in data:
                    fare=data["final_fare_inr"]
                    if isinstance(fare,bool) or not isinstance(fare,int) or fare<0 or fare>1000000:
                        return self.send_json(400,{"error":"Final fare must be a whole amount between ₹0 and ₹10,00,000."})
                    db.execute("UPDATE bookings SET final_fare_inr=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE booking_id=?",(fare,bid))
                    db.execute("INSERT INTO booking_events(booking_id,event_type,message) VALUES(?,?,?)",(bid,"final_fare_updated",f"Final fare updated to ₹{fare}."))
                    return self.send_json(200,{"ok":True,"final_fare_inr":fare})
                if booking["status"] in ("completed","cancelled"):
                    return self.send_json(409,{"error":"This ride is closed and can’t be changed."})
                if "driver_id" in data:
                    if booking["status"]=="in_progress":return self.send_json(409,{"error":"A ride in progress can’t be reassigned."})
                    try: driver_id=int(driver)
                    except (TypeError,ValueError): return self.send_json(400,{"error":"Choose an available driver."})
                    d=db.execute("SELECT driver_id,vehicle_id,status,full_name,free_trial_eligible,free_trial_started_at,free_trial_ends_at FROM drivers WHERE driver_id=? AND is_active=1",(driver_id,)).fetchone()
                    if not d:return self.send_json(400,{"error":"Driver not found or inactive."})
                    if driver_trial_info(d)["status"] == "expired":return self.send_json(409,{"error":"This driver's free trial has ended; discuss continued access before assigning another ride."})
                    if not d["vehicle_id"]:return self.send_json(400,{"error":"Assign a vehicle to this driver first."})
                    if d["status"]!="available":return self.send_json(409,{"error":"This driver is not marked available."})
                    start,end=booking_window(booking)
                    existing=db.execute("SELECT scheduled_at,return_at,estimated_distance_km,trip_type FROM bookings WHERE driver_id=? AND booking_id<>? AND status IN ('driver_assigned','in_progress')",(d["driver_id"],bid)).fetchall()
                    for other in existing:
                        other_start,other_end=booking_window(other)
                        if start<other_end and other_start<end:
                            return self.send_json(409,{"error":"This driver already has a ride during that time."})
                    previous_driver=booking["driver_id"]
                    db.execute("UPDATE bookings SET driver_id=?,vehicle_id=?,status='driver_assigned',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE booking_id=?",(d["driver_id"],d["vehicle_id"],bid))
                    db.execute("INSERT INTO booking_events(booking_id,event_type,message) VALUES(?,?,?)",(bid,"driver_assigned",f"Driver {d['full_name']} was assigned."))
                    if previous_driver and previous_driver!=d["driver_id"]:
                        active=db.execute("SELECT COUNT(*) FROM bookings WHERE driver_id=? AND booking_id<>? AND status IN ('driver_assigned','in_progress')",(previous_driver,bid)).fetchone()[0]
                        if not active:db.execute("UPDATE drivers SET status='available' WHERE driver_id=? AND is_active=1",(previous_driver,))
                    status="driver_assigned"
                else:
                    transitions={"requested":{"confirmed","cancelled"},"confirmed":{"cancelled"},"driver_assigned":{"in_progress","cancelled"},"in_progress":{"completed"},"completed":set(),"cancelled":set()}
                    if status not in transitions.get(booking["status"],set()):
                        return self.send_json(409,{"error":f"A ride cannot move from {booking['status']} to {status}."})
                    if status in ("driver_assigned","in_progress") and not booking["driver_id"]:
                        return self.send_json(400,{"error":"Assign a driver before starting this ride."})
                    db.execute("UPDATE bookings SET status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE booking_id=?",(status,bid))
                    message={"requested":"Ride request received.","confirmed":"Ride confirmed by the operator.","driver_assigned":"Driver assigned.","in_progress":"Your ride has started.","completed":"Ride completed.","cancelled":"Ride cancelled."}[status]
                    db.execute("INSERT INTO booking_events(booking_id,event_type,message) VALUES(?,?,?)",(bid,status,message))
                current_driver=driver if "driver_id" in data else booking["driver_id"]
                if current_driver:
                    if status=="in_progress":db.execute("UPDATE drivers SET status='on_trip' WHERE driver_id=?",(current_driver,))
                    elif status in ("completed","cancelled"):
                        active=db.execute("SELECT COUNT(*) FROM bookings WHERE driver_id=? AND booking_id<>? AND status IN ('driver_assigned','in_progress')",(current_driver,bid)).fetchone()[0]
                        if not active:db.execute("UPDATE drivers SET status='available' WHERE driver_id=? AND is_active=1",(current_driver,))
            return self.send_json(200,{"ok":True,"status":status})
        m=re.fullmatch(r"/api/admin/drivers/(\d+)",path)
        if m:
            status=data.get("status")
            if status not in ("offline","available","on_trip","inactive"):return self.send_json(400,{"error":"Invalid driver status"})
            with connect() as db:
                active=db.execute("SELECT COUNT(*) FROM bookings WHERE driver_id=? AND status IN ('driver_assigned','in_progress')",(int(m.group(1)),)).fetchone()[0]
                if active and status in ("offline","inactive"):
                    return self.send_json(409,{"error":"This driver has an active assigned ride and can’t be taken offline."})
                if status=="on_trip" and not db.execute("SELECT 1 FROM bookings WHERE driver_id=? AND status='in_progress' LIMIT 1",(int(m.group(1)),)).fetchone():
                    return self.send_json(409,{"error":"Mark a booking as in progress to set a driver on trip."})
                cur=db.execute("UPDATE drivers SET status=?,is_active=? WHERE driver_id=?",(status,0 if status=="inactive" else 1,int(m.group(1))))
            return self.send_json(200,{"ok":True}) if cur.rowcount else self.send_json(404,{"error":"Driver not found"})
        lead_match = re.fullmatch(r"/api/admin/driver-leads/(\d+)", path)
        if lead_match:
            status = data.get("status")
            if status not in ("new", "contacted", "invited", "closed"):
                return self.send_json(400, {"error": "Choose a valid enquiry status."})
            with connect() as db:
                cur = db.execute("UPDATE driver_interest_leads SET status=? WHERE lead_id=?", (status, int(lead_match.group(1))))
            return self.send_json(200, {"ok": True, "status": status}) if cur.rowcount else self.send_json(404, {"error": "Driver enquiry not found."})
        return self.send_json(404,{"error":"Not found"})

if __name__ == "__main__":
    print(f"Skyrocket Ride Services listening on {HOST}:{PORT}")
    ThreadingHTTPServer((HOST,PORT),Handler).serve_forever()
