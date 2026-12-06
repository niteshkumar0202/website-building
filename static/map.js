(() => {
  const coords = {
    "Indiranagar": [12.9784, 77.6408],
    "MG Road": [12.9756, 77.6066],
    "Koramangala": [12.9352, 77.6245],
    "Whitefield": [12.9698, 77.75],
    "Electronic City": [12.8399, 77.677],
    "Jayanagar": [12.925, 77.5938],
    "Majestic": [12.9767, 77.5713],
    "Yeshwanthpur": [13.0285, 77.5407],
    "Hebbal": [13.0358, 77.597],
    "Kempegowda International Airport": [13.1986, 77.7066],
    "Mysuru": [12.2958, 76.6394],
    "Coorg": [12.3375, 75.8069],
    "Chennai": [13.0827, 80.2707]
  };
  window.SKYROCKET_COORDS = coords;

  const canvas = document.getElementById("routeMap");
  const status = document.getElementById("routeMapStatus");
  if (!canvas || !status) return;
  if (!window.L) {
    status.textContent = "The map could not load. You can still enter a listed location and request a fare estimate.";
    return;
  }

  const map = L.map(canvas, { scrollWheelZoom: false }).setView([12.9716, 77.5946], 10);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

  let pickupMarker = null;
  let dropoffMarker = null;
  let routeLine = null;

  function makeMarker(point, kind, label) {
    const letter = kind === "pickup" ? "P" : "D";
    const marker = L.marker(point, {
      icon: L.divIcon({
        className: `route-pin route-pin--${kind}`,
        html: `<span>${letter}</span>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      })
    }).addTo(map);
    const popup = document.createElement("strong");
    popup.textContent = `${kind === "pickup" ? "Pickup" : "Drop-off"} · ${label}`;
    marker.bindPopup(popup);
    return marker;
  }

  function clearRoute() {
    [pickupMarker, dropoffMarker, routeLine].forEach(layer => {
      if (layer) map.removeLayer(layer);
    });
    pickupMarker = dropoffMarker = routeLine = null;
  }

  window.updateRouteMap = ({ pickup, dropoff, tripType, returnTrip }) => {
    const start = coords[pickup];
    const end = coords[dropoff];
    clearRoute();
    if (!start || !end) {
      status.textContent = "Choose both places from the suggestion list to show them on the map.";
      return;
    }
    pickupMarker = makeMarker(start, "pickup", pickup);
    if (pickup !== dropoff) {
      dropoffMarker = makeMarker(end, "dropoff", dropoff);
      routeLine = L.polyline([start, end], {
        color: "#0e6b4d",
        weight: 4,
        opacity: 0.82,
        dashArray: "8 8"
      }).addTo(map);
      map.fitBounds(L.latLngBounds(start, end), { padding: [32, 32], maxZoom: 12 });
    } else {
      map.setView(start, 14);
    }
    const suffix = tripType === "outstation" && returnTrip ? " · return trip" : "";
    status.textContent = `${pickup} → ${dropoff}${suffix}`;
  };
})();
