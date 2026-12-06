# Skyrocket Ride Services architecture

The attached component sketch is a useful target for a growing cab platform. The current public site is an early-feedback pilot, so its booking, operator and driver administration flows stay in one deployable service while the data and external integrations remain clearly separated.

## Current pilot

```mermaid
flowchart LR
  C[Customer booking PWA] --> A[Skyrocket booking API]
  O[Operator desk] --> A
  A --> DB[(SQLite on Railway volume)]
  A --> R[Google Routes API<br/>traffic-aware ETA]
  C --> M[Google Maps JavaScript map]
  M --> C
  D[Driver records] --> DB
```

- The booking API stores customers, ride requests, driver and vehicle records, coordinates, hex-zone IDs, estimates and status events.
- The operator desk confirms requests, assigns a staff driver and vehicle, updates ride status and records the final fare.
- Google Maps Routes calculates the route, route distance, traffic-adjusted duration and estimated arrival time when restricted API keys are configured. The route is drawn on Google Maps.
- Bengaluru hex zones are calculated from the selected pickup and drop-off coordinates. They support area grouping and operations reporting; the current fare rule still uses the selected route distance and the sedan/SUV/EV tariff.
- When Google keys are absent or the provider cannot return a route, the site labels its fare and straight-line map preview as approximate.
- Customer login, driver app/live GPS, automatic matching, push notifications, trip-history service and payments are not part of this pilot.

## Request flow

1. The customer chooses the ride type and pickup time, then selects a listed place, taps device location or pins a drop-off.
2. On an explicit route request, the server asks Google Routes for a traffic-aware driving route using the selected pickup time. The customer sees the route, distance, ETA, expected drop-off time and pickup/drop-off hex cells on Google Maps.
3. On booking submission, the server validates both points and recalculates the route and fare. It writes the booking, coordinates, zone IDs, fare and first status event to SQLite.
4. The operator reviews the request, opens the route in Google Maps, assigns an available staff driver and manages status/final fare.

The provider returns current conditions for near-term departures. For trips scheduled further ahead, the ETA uses more historical traffic patterns; all ETAs remain estimates.

## Future service boundaries

The sketch’s API gateway, Cab Search Service, Driver Management Service, Cab Booking Service, status/event queue, Notifications, Trip History, Auth/User and Payments components are reasonable later boundaries. Split them when usage, independent teams, uptime requirements or driver dispatch volume justify the added operational work:

- **API gateway and customer auth:** common authentication, request limits and client version handling.
- **Cab Search:** quotes, service-area checks and request intake.
- **Driver Management:** driver online status, location freshness, availability, vehicle eligibility and reservation locks.
- **Cab Booking:** confirmation, assignment, cancellations and booking state transitions.
- **Status/event queue:** publish durable booking/driver events for consumers.
- **Notifications and trips:** send customer updates and build customer trip history from events.
- **Payments:** authorize, collect, refund and reconcile through a payment provider.

The first scaling step should be a reliable transactional database and explicit booking/driver status rules. Add event delivery and retry handling before splitting the code into separately deployed services.
