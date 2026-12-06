#!/usr/bin/env python3
"""Insert clearly fake, repeatable records for local booking-flow review."""
from pathlib import Path
from datetime import date, timedelta
import os, sqlite3

root=Path(__file__).resolve().parent
db_path=Path(os.environ.get("CAB_DB",root/"cab_booking.sqlite"))
db_path.parent.mkdir(parents=True,exist_ok=True)
con=sqlite3.connect(db_path)
con.execute("PRAGMA foreign_keys = ON")
con.executescript((root/"schema.sql").read_text())

# .invalid is a reserved, non-deliverable email domain. Phone values are
# intentionally invalid for Indian mobile numbers and are for display only.
customers=[
 ("Demo Customer One","+910000000001","demo.one@example.invalid"),
 ("Demo Customer Two","+910000000002","demo.two@example.invalid"),
]
for row in customers:
 con.execute("INSERT OR IGNORE INTO customers(full_name,phone_e164,email) VALUES(?,?,?)",row)

vehicles=[
 ("KA-DEMO-0001","Demo CNG Sedan","sedan","cng",4),
 ("KA-DEMO-0002","Demo Electric Sedan","ev","electric",4),
]
for row in vehicles:
 con.execute("INSERT OR IGNORE INTO vehicles(registration_number,make_model,segment,fuel_type,seats) VALUES(?,?,?,?,?)",row)
vehicle_ids={r[0]:r[1] for r in con.execute("SELECT registration_number,vehicle_id FROM vehicles WHERE registration_number LIKE 'KA-DEMO-%'")}
drivers=[
 ("Demo Driver One","+910000000101","DEMO-LIC-0001",vehicle_ids["KA-DEMO-0001"]),
 ("Demo Driver Two","+910000000102","DEMO-LIC-0002",vehicle_ids["KA-DEMO-0002"]),
]
for name,phone,lic,vid in drivers:
 con.execute("INSERT OR IGNORE INTO drivers(full_name,phone_e164,license_number,vehicle_id,employment_type,status) VALUES(?,?,?,?, 'staff','available')",(name,phone,lic,vid))
customer_ids={r[0]:r[1] for r in con.execute("SELECT phone_e164,customer_id FROM customers WHERE phone_e164 LIKE '+91000000000%'")}
driver_ids={r[0]:r[1] for r in con.execute("SELECT license_number,driver_id FROM drivers WHERE license_number LIKE 'DEMO-LIC-%'")}

tomorrow=(date.today()+timedelta(days=1)).isoformat()
day_after=(date.today()+timedelta(days=2)).isoformat()
return_day=(date.today()+timedelta(days=3)).isoformat()
rides=[
 ("DEMO-LOCAL-001",customer_ids["+910000000001"],driver_ids["DEMO-LIC-0001"],vehicle_ids["KA-DEMO-0001"],"Indiranagar","MG Road","local","sedan",f"{tomorrow}T10:00",None,12,292,"confirmed"),
 ("DEMO-AIRPORT-001",customer_ids["+910000000002"],driver_ids["DEMO-LIC-0002"],vehicle_ids["KA-DEMO-0002"],"Koramangala","Kempegowda International Airport","airport","ev",f"{tomorrow}T14:30",None,41,1108,"driver_assigned"),
 ("DEMO-OUTSTATION-001",customer_ids["+910000000001"],None,None,"Bengaluru","Mysuru","outstation","sedan",f"{day_after}T07:00",return_day,300,4320,"requested"),
]
for r in rides:
 con.execute("""INSERT OR IGNORE INTO bookings(booking_ref,customer_id,driver_id,vehicle_id,pickup_text,dropoff_text,trip_type,cab_type,scheduled_at,return_at,estimated_distance_km,estimated_fare_inr,status,privacy_consent_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))""",r)
for (ref,) in con.execute("SELECT booking_ref FROM bookings WHERE booking_ref LIKE 'DEMO-%'").fetchall():
 booking_id=con.execute("SELECT booking_id,status FROM bookings WHERE booking_ref=?",(ref,)).fetchone()
 if not con.execute("SELECT 1 FROM booking_events WHERE booking_id=?",(booking_id[0],)).fetchone():
  con.execute("INSERT INTO booking_events(booking_id,event_type,message) VALUES(?,?,?)",(booking_id[0],booking_id[1],"Demo booking status for local review."))
con.commit()
print(f"Demo records ready in {db_path}")
print("Customers:",con.execute("SELECT COUNT(*) FROM customers WHERE phone_e164 LIKE '+91000000000%'").fetchone()[0])
print("Drivers:",con.execute("SELECT COUNT(*) FROM drivers WHERE license_number LIKE 'DEMO-LIC-%'").fetchone()[0])
print("Bookings:",con.execute("SELECT COUNT(*) FROM bookings WHERE booking_ref LIKE 'DEMO-%'").fetchone()[0])
con.close()
