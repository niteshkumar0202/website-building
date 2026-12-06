# Skyrocket Ride Services — Bengaluru

A responsive cab booking website with an installable customer PWA and a private operator desk. Booking, customer, driver, vehicle and status-history data is stored in SQLite. It is built for local evaluation and can be deployed behind HTTPS with persistent storage.

## What is included

- Customer booking for Bengaluru local rides, Kempegowda airport transfers in either direction, and outstation trips
- Sedan, SUV and electric sedan choices, date/time selection, optional outstation return date, an upfront estimate, and an interactive pickup/drop-off map
- Server-side route estimate and fare calculation for the built-in location list
- Booking reference and phone based ride lookup, including status updates and assigned driver/vehicle details
- Responsive operator portal with password sign-in, booking queue, customer list, driver and vehicle entry, driver assignment, status changes, and final fare entry
- SQLite schema for customers, drivers, vehicles, bookings and a booking event timeline
- Repeatable fake customer, driver, vehicle and ride records for checking the operator screens
- Installable progressive web app shell with offline page caching; booking submission requires a live connection

## Start locally

Requires Python 3.10 or newer; the application server has no third-party Python dependencies.

```sh
# Run these commands from the app directory (repository root on GitHub).
# In the local Codex workspace, that directory is outputs/bengaluru_cab_app.
export CAB_ADMIN_PASSWORD='choose-a-long-private-password'
export CAB_SESSION_SECRET="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
python3 server.py
```

Open `http://127.0.0.1:8000` for customer bookings, `/track` for ride lookup and `/operator` for the operator desk. The database file `cab_booking.sqlite` is created in this folder on first run. Back it up securely.

To add demo data, stop the server and run `python3 seed_demo.py`. Demo rows use reserved `.invalid` emails and deliberately non-real phone numbers; they are only for operator screen review. They are excluded from the Docker image.

## Deployment configuration

The included Dockerfile and Railway configuration expect a persistent volume mounted at `/data`. Configure `CAB_ADMIN_PASSWORD` and `CAB_SESSION_SECRET` as private environment variables. The container uses `CAB_DB=/data/cab_booking.sqlite`, listens on `0.0.0.0:8000`, and enables secure cookies. Keep the database on persistent storage and set up encrypted backups before accepting real bookings.

## Estimate and service limits

The booking map uses Leaflet with OpenStreetMap raster tiles and visible attribution. Route distance is a straight-line estimate multiplied by a simple road factor using the built-in place list; the line on the map is not navigation or a road route. Standard OpenStreetMap tiles are best-effort and have no service-level guarantee. Follow the tile usage policy and switch to a commercial or self-hosted provider if usage grows. Outstation return bookings bill estimated distance in both directions, with the minimum kilometre charge and driver allowance reflected in the displayed estimate; tolls and final fare remain subject to operator confirmation. Airport transfers include a fixed estimate allowance. The operator confirms the ride and final fare.

This build does not include payment processing, a maps provider, SMS/WhatsApp notifications, real-time driver GPS, a separate driver login, or an automatic dispatch service. The customer interface is an installable web app rather than a native iOS/Android app. Before opening public bookings, confirm the business tariff, permits, data retention policy and privacy terms, and deploy with HTTPS and persistent storage. Do not commit environment secrets or the SQLite database.
