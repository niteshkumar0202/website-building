# Skyrocket Ride Services — Bengaluru

A responsive cab booking website with an installable customer PWA and a private operator desk. Booking, customer, driver, vehicle and status-history data is stored in SQLite. It is built for local evaluation and can be deployed behind HTTPS with persistent storage.

## What is included

- Customer booking for Bengaluru local rides, Kempegowda airport transfers in either direction, and outstation trips
- Sedan, SUV and electric sedan choices, date/time selection, optional outstation return date, an upfront estimate, and an interactive pickup/drop-off map
- Customer-initiated device location, map-pinned drop-off points, Bengaluru hex-zone IDs, and traffic-aware route/ETA estimates when Google Maps keys are configured
- Server-side fare calculation using the selected driving route when available; an explicitly approximate estimate remains available until maps are configured
- Booking reference and phone based ride lookup, including status updates and assigned driver/vehicle details
- Responsive operator portal with password sign-in, booking queue, customer list, driver and vehicle entry, driver assignment, status changes, final fare entry, and one-time staff driver access-code issue/reset
- SQLite schema for customers, drivers, vehicles, bookings and a booking event timeline
- Repeatable fake customer, driver, vehicle and ride records for checking the operator screens
- Separate installable customer and driver web app entry points with offline page caching; booking submission and ride updates require a live connection

## Start locally

Requires Python 3.10 or newer; the application server has no third-party Python dependencies.

```sh
# Run these commands from the app directory (repository root on GitHub).
# In the local Codex workspace, that directory is outputs/bengaluru_cab_app.
export CAB_ADMIN_PASSWORD='choose-a-long-private-password'
export CAB_SESSION_SECRET="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
python3 server.py
```

Open `http://127.0.0.1:8000` for customer bookings, `/track` for ride lookup, `/drivers` for driver pilot enquiries, `/operator` for the owner desk and `/driver` for driver sign-in. Driver enquiries are stored with a consent timestamp and reviewed from the operator desk’s Driver enquiries tab. The operator creates driver accounts and shares each one-time access code out of band. Codes are stored as salted hashes; a reset replaces the previous code. The database file `cab_booking.sqlite` is created in this folder on first run. Back it up securely.

To enroll a driver in the two-month free driver desk pilot, leave the offer checkbox selected when creating an account or use **Enroll in offer** in the Drivers tab. The two calendar months start at first successful sign-in in Asia/Kolkata time. No automatic payment is taken. When the trial ends, new trip assignments pause; rides already assigned remain available to complete. Contact Skyrocket at 9430357004 to discuss continued access.

To add demo data, stop the server and run `python3 seed_demo.py`. Demo rows use reserved `.invalid` emails and deliberately non-real phone numbers; they are only for operator screen review. They are excluded from the Docker image.

## Deployment configuration

The included Dockerfile and Railway configuration expect a persistent volume mounted at `/data`. Configure `CAB_ADMIN_PASSWORD` and `CAB_SESSION_SECRET` as private environment variables. For maps, add two separate Google keys:

- `GOOGLE_MAPS_JS_KEY`: browser key restricted to your website’s HTTP referrers and the Maps JavaScript API.
- `GOOGLE_ROUTES_API_KEY`: server-only key restricted to the Routes API. Never expose this key in the page.

The container uses `CAB_DB=/data/cab_booking.sqlite`, listens on `0.0.0.0:8000`, and enables secure cookies. Keep the database on persistent storage and set up encrypted backups before accepting real bookings.

## Maps, traffic and fares

The booking page uses Google Maps when `GOOGLE_MAPS_JS_KEY` is configured, and sends route requests from the server to Google Routes when both keys are configured. Requests use traffic-aware routing for the selected pickup time. The map shows the route, distance, estimated travel time, expected drop-off time and pickup/drop-off hex zones. Near-term pickup times use more current traffic data; farther-future trips lean more on historical patterns. An ETA is an estimate, not a guarantee.

Google Maps JavaScript and traffic-aware Routes requests require billing. Traffic-aware route requests use a higher-priced Routes API tier than traffic-unaware requests. Set API restrictions, daily quotas and budget alerts in Google Cloud before enabling the keys. If the keys are missing or the provider is unavailable, the site clearly labels the fare as approximate and shows a dashed straight-line preview. It does not send route data to another map provider.

When Google Maps is not configured, the page uses Leaflet with OpenStreetMap raster tiles and visible attribution. Standard OSM tiles are best-effort and have no service-level guarantee. Outstation return bookings bill the estimated one-way route distance in both directions, with the minimum kilometre charge and driver allowance reflected in the estimate; tolls and final fare remain subject to operator confirmation. Airport transfers include a fixed estimate allowance.

The database stores customer-selected coordinates and Bengaluru hex-zone IDs to help the operator locate stops and group them for analysis. It does not store Google route geometry or Google route duration. The customer name, phone and email are not sent to Google Maps. Device location is read only after the customer taps the location button.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how this single-service feedback pilot maps to the service sketch and a staged path toward driver dispatch, notifications, trip history and payments.

The customer and driver interfaces are installable web apps rather than native iOS/Android apps. Drivers can see only their assigned active rides, call the passenger, open directions in Google Maps and move a ride from assigned to in progress to completed. The external Maps directions link does not require a Google Maps API key. Driver sign-in uses a 12-hour secure session and a basic per-phone attempt limit. Before opening public bookings, confirm the business tariff, permits, data retention policy and privacy terms, and deploy with HTTPS and persistent storage. Do not commit environment secrets or the SQLite database.
