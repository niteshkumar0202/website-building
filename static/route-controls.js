(() => {
  const $ = id => document.getElementById(id);
  const coords = window.SKYROCKET_COORDS || {};
  let config = { traffic_routing_enabled: false };
  let customPickupLabel = "";
  let customDropoffLabel = "";
  let routeQuote = null;
  let quoteKey = "";

  function routeActionLabel() {
    return config.traffic_routing_enabled ? "Get live traffic route & fare" : "Get approximate route & fare";
  }

  const pointFor = id => coords[$(id).value.trim()] || null;
  const currentKey = () => JSON.stringify([pointFor("pickup"), pointFor("dropoff")]);
  const pointObject = point => point ? { lat: Number(point[0]), lon: Number(point[1]) } : null;

  function clearRoute() {
    routeQuote = null;
    quoteKey = "";
    window.SKYROCKET_ROUTE_DISTANCE = null;
    window.SKYROCKET_TRAFFIC_ROUTE = null;
    window.SKYROCKET_TRAFFIC_DATA = null;
    window.SKYROCKET_ROUTE_ZONES = null;
  }

  function approximateKm(start, end) {
    if (!start || !end) return 12;
    const radians = value => value * Math.PI / 180;
    const lat1 = start[0], lon1 = start[1], lat2 = end[0], lon2 = end[1];
    const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
    return Math.max(3, Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.28 * 10) / 10);
  }

  function routeIsCurrent() {
    return Boolean(routeQuote && quoteKey === currentKey());
  }

  function currentDistance() {
    return routeIsCurrent() && routeQuote.routed
      ? Number(routeQuote.distance_km)
      : approximateKm(pointFor("pickup"), pointFor("dropoff"));
  }

  function formatDropoff(value) {
    if (!value) return "—";
    return new Date(value).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "numeric",
      minute: "2-digit"
    });
  }

  function updateFare() {
    const km = currentDistance();
    const tripButton = document.querySelector(".trip-switch button.active");
    const carButton = document.querySelector(".vehicle.active");
    const trip = tripButton ? tripButton.dataset.trip : "airport";
    const car = carButton ? carButton.dataset.car : "sedan";
    const rules = {
      sedan: { base: 100, city: 24, out: 14 },
      suv: { base: 115, city: 28, out: 19 },
      ev: { base: 100, city: 24, out: 15 }
    }[car];
    const returnTrip = Boolean($("returnDate").value);
    let fare;
    if (trip === "outstation") {
      const billedKm = returnTrip ? Math.max(300, km * 2) : Math.max(300, km);
      fare = Math.round(billedKm * rules.out + 400 + (car === "suv" ? 250 : 120));
      $("distanceText").textContent = km.toFixed(1) + " km" + (returnTrip ? " each way · return trip" : " one way");
      $("priceNote").textContent = Math.round(billedKm) + " km billed · driver allowance included · tolls extra" +
        (routeIsCurrent() && routeQuote.routed ? " · live traffic route" : " · approximate route");
    } else {
      fare = Math.round(rules.base + Math.max(0, km - 4) * rules.city + (trip === "airport" ? 120 : 0));
      $("distanceText").textContent = routeIsCurrent() && routeQuote.routed ? km.toFixed(1) + " km · road route" : "About " + km.toFixed(1) + " km";
      $("priceNote").textContent = (trip === "airport" ? "Airport allowance included · tolls/final fare may vary" : "Final fare may vary") +
        (routeIsCurrent() && routeQuote.routed ? " · live traffic route" : " · approximate route");
    }
    $("price").textContent = "₹" + fare.toLocaleString("en-IN");
    $("arrivalText").textContent = routeIsCurrent() && routeQuote.routed ? formatDropoff(routeQuote.dropoff_time) : "—";
  }

  function updateMap() {
    const pickup = pointFor("pickup");
    const dropoff = pointFor("dropoff");
    window.updateRouteMap?.({
      pickup: $("pickup").value.trim(),
      dropoff: $("dropoff").value.trim(),
      pickupCoordinates: pointObject(pickup),
      dropoffCoordinates: pointObject(dropoff),
      pickupZone: routeIsCurrent() ? routeQuote.pickup_zone : null,
      dropoffZone: routeIsCurrent() ? routeQuote.dropoff_zone : null
    });
  }

  function fieldChanged(which) {
    const value = $(which).value.trim();
    const known = Boolean(coords[value]);
    if (which === "pickup" && value !== customPickupLabel && !known) {
      if (customPickupLabel) delete coords[customPickupLabel];
      customPickupLabel = "";
    }
    if (which === "dropoff" && value !== customDropoffLabel && !known) {
      if (customDropoffLabel) delete coords[customDropoffLabel];
      customDropoffLabel = "";
      window.SKYROCKET_CUSTOM_DROPOFF = false;
    } else if (which === "dropoff" && value !== customDropoffLabel && known) {
      window.SKYROCKET_CUSTOM_DROPOFF = false;
    }
    if (which === "dropoff" && window.SKYROCKET_CUSTOM_DROPOFF !== true) {
      const activeTrip = document.querySelector(".trip-switch button.active");
      const pickupName = $("pickup").value.trim().toLowerCase();
      if (activeTrip && activeTrip.dataset.trip === "airport" &&
          !pickupName.includes("airport") && !value.toLowerCase().includes("airport")) {
        $("dropoff").value = "Kempegowda International Airport";
      }
    }
    clearRoute();
    updateFare();
    updateMap();
  }

  async function requestRoute() {
    const pickup = pointFor("pickup");
    const dropoff = pointFor("dropoff");
    if (!pickup || !dropoff) {
      $("mapHelp").textContent = "Choose a listed place, use device location, or pin both route points before requesting a route.";
      return;
    }
    if (!window.SKYROCKET_MAP_MODE) {
      $("mapHelp").textContent = "The map is still loading. Try the route estimate again in a moment.";
      return;
    }
    if (config.traffic_routing_enabled && window.SKYROCKET_MAP_MODE !== "google") {
      $("mapHelp").textContent = "Google Maps did not load, so live traffic was not requested. Try again after the map is available.";
      return;
    }
    const button = $("requestRoute");
    button.disabled = true;
    button.textContent = config.traffic_routing_enabled ? "Getting traffic-aware route…" : "Calculating approximate fare…";
    $("mapHelp").textContent = config.traffic_routing_enabled
      ? "Sending the selected points and pickup time to Google Maps Routes for a traffic-aware ETA."
      : "Road routing is not configured yet. The map will show hex zones and an approximate distance.";
    try {
      const departure = new Date($("date").value + "T" + $("time").value);
      const response = await fetch("/api/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pickup_coordinates: pointObject(pickup),
          dropoff_coordinates: pointObject(dropoff),
          departure_time: Number.isNaN(departure.getTime()) ? null : departure.toISOString(),
          google_map_ready: window.SKYROCKET_MAP_MODE === "google"
        })
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not calculate the route.");
      routeQuote = data;
      quoteKey = currentKey();
      if (data.routed && data.traffic_aware && window.SKYROCKET_MAP_MODE === "google") {
        window.SKYROCKET_ROUTE_DISTANCE = {
          from: $("pickup").value.trim(),
          to: $("dropoff").value.trim(),
          km: Number(data.distance_km)
        };
        window.SKYROCKET_TRAFFIC_ROUTE = data.encoded_polyline;
        window.SKYROCKET_TRAFFIC_DATA = {
          distance_km: data.distance_km,
          duration_minutes: data.duration_minutes,
          traffic_delay_minutes: data.traffic_delay_minutes,
          dropoff_label: formatDropoff(data.dropoff_time),
          dropoff_time: data.dropoff_time
        };
      }
      window.SKYROCKET_ROUTE_ZONES = {
        pickup_zone: data.pickup_zone,
        dropoff_zone: data.dropoff_zone
      };
      updateFare();
      updateMap();
      $("mapHelp").textContent = data.routed
        ? "Traffic-aware ETA for the selected pickup time. Live conditions matter more for near-term trips; future trips also use historical traffic."
        : "Live traffic routing is not configured or could not respond. The fare uses an approximate distance; hex zones are shown.";
    } catch (error) {
      $("mapHelp").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = routeActionLabel();
    }
  }

  $("useMyLocation").addEventListener("click", () => {
    if (!navigator.geolocation) {
      $("mapHelp").textContent = "This browser does not provide device location. Choose a listed pickup or pin one on the map.";
      return;
    }
    const button = $("useMyLocation");
    button.disabled = true;
    button.textContent = "Finding your location…";
    $("mapHelp").textContent = "Your browser will ask permission to share this device’s pickup location.";
    navigator.geolocation.getCurrentPosition(position => {
      const label = "Current device location";
      if (customPickupLabel) delete coords[customPickupLabel];
      customPickupLabel = label;
      coords[label] = [position.coords.latitude, position.coords.longitude];
      $("pickup").value = label;
      clearRoute();
      $("pickup").dispatchEvent(new Event("input", { bubbles: true }));
      updateFare();
      updateMap();
      $("mapHelp").textContent = "Pickup set from this device. Tap “" + routeActionLabel() + "” to update the estimate.";
      button.disabled = false;
      button.textContent = "Use my location for pickup";
    }, error => {
      const message = error.code === 1
        ? "Location permission was denied. Allow location in your browser settings or choose a pickup from the list."
        : error.code === 3
          ? "The location request timed out. Try again or choose a pickup from the list."
          : "Could not find this device’s location. Choose a pickup from the list or pin it on the map.";
      $("mapHelp").textContent = message;
      button.disabled = false;
      button.textContent = "Use my location for pickup";
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
  });

  $("pinDropoff").addEventListener("click", () => {
    const active = $("pinDropoff").dataset.active !== "true";
    $("pinDropoff").dataset.active = active ? "true" : "false";
    window.setRouteMapPickingMode?.(active);
    $("pinDropoff").textContent = active ? "Tap the map to set drop-off" : "Pin drop-off on map";
    $("mapHelp").textContent = active ? "Tap the map where the passenger should be dropped off." : "Use the buttons to set your pickup and drop-off.";
  });

  window.onRouteMapPointSelected = (lat, lon) => {
    const label = "Pinned map location";
    if (customDropoffLabel) delete coords[customDropoffLabel];
    customDropoffLabel = label;
    coords[label] = [Number(lat), Number(lon)];
    $("dropoff").value = label;
    $("pinDropoff").dataset.active = "false";
    $("pinDropoff").textContent = "Pin drop-off on map";
    window.SKYROCKET_CUSTOM_DROPOFF = true;
    clearRoute();
    $("dropoff").dispatchEvent(new Event("input", { bubbles: true }));
    updateFare();
    updateMap();
    $("mapHelp").textContent = "Drop-off pinned. Tap “" + routeActionLabel() + "” to update the estimate.";
  };

  $("requestRoute").addEventListener("click", requestRoute);
  $("pickup").addEventListener("input", () => fieldChanged("pickup"));
  $("dropoff").addEventListener("input", () => fieldChanged("dropoff"));
  $("date").addEventListener("change", () => { clearRoute(); updateFare(); updateMap(); });
  $("time").addEventListener("change", () => { clearRoute(); updateFare(); updateMap(); });
  $("bookingForm").addEventListener("reset", () => {
    window.setTimeout(() => {
      if (customPickupLabel) delete coords[customPickupLabel];
      if (customDropoffLabel) delete coords[customDropoffLabel];
      customPickupLabel = "";
      customDropoffLabel = "";
      window.SKYROCKET_CUSTOM_DROPOFF = false;
      clearRoute();
      updateFare();
      updateMap();
    }, 0);
  });

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, options = {}) => {
    let path = "";
    try { path = new URL(typeof input === "string" ? input : input.url, location.href).pathname; } catch {}
    if (path === "/api/bookings" && typeof options.body === "string") {
      try {
        const body = JSON.parse(options.body);
        const pickup = coords[String(body.pickup || "").trim()];
        const dropoff = coords[String(body.dropoff || "").trim()];
        if (pickup) body.pickup_coordinates = pointObject(pickup);
        if (dropoff) body.dropoff_coordinates = pointObject(dropoff);
        body.google_map_ready = window.SKYROCKET_MAP_MODE === "google";
        options = { ...options, body: JSON.stringify(body) };
      } catch {}
    }
    return nativeFetch(input, options);
  };

  fetch("/api/map-config").then(response => response.json()).then(data => {
    config = data;
    $("requestRoute").textContent = routeActionLabel();
    if (!data.traffic_routing_enabled) {
      $("mapHelp").textContent = "Device location and hex zones are ready. Live traffic ETA needs Google Maps keys; the current fare is approximate.";
    } else {
      $("mapHelp").textContent = "Device location and live traffic routes are ready. Choose a pickup time to see the estimated drop-off time.";
    }
  }).catch(() => {});
})();
