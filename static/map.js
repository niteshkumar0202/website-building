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

  let pendingOptions = null;
  let pickingDropoff = false;
  let mapMode = "";
  let leafletMap = null;
  let googleMap = null;
  let leafletLayers = [];
  let googleLayers = [];
  window.SKYROCKET_MAP_MODE = "";

  function selectedPoint(data, key, labelKey) {
    if (data[key]) return [Number(data[key].lat), Number(data[key].lon)];
    const point = coords[data[labelKey]];
    return point ? point.slice() : null;
  }

  function zoneFor(data, kind) {
    return data[kind + "Zone"] || (window.SKYROCKET_ROUTE_ZONES && window.SKYROCKET_ROUTE_ZONES[kind + "_zone"]) || null;
  }

  function clearLeaflet() {
    leafletLayers.forEach(layer => leafletMap.removeLayer(layer));
    leafletLayers = [];
  }

  function clearGoogle() {
    googleLayers.forEach(layer => {
      if (layer.setMap) layer.setMap(null);
    });
    googleLayers = [];
  }

  function zoneText(data) {
    const pickup = zoneFor(data, "pickup");
    const dropoff = zoneFor(data, "dropoff");
    return pickup && dropoff ? " · zones " + pickup.zone_id + " → " + dropoff.zone_id : "";
  }

  function setStatus(data, routed, distance, duration, arrival) {
    const zones = zoneText(data);
    if (routed) {
      let text = "Live traffic route · " + Number(distance).toFixed(1) + " km · ETA " + Math.round(Number(duration)) + " min";
      if (arrival) text += " · drop-off around " + arrival;
      status.textContent = text + zones;
    } else {
      status.textContent = "Approximate preview · live traffic route not configured" + zones;
    }
  }

  function makeLeafletMarker(point, kind, label) {
    const marker = L.marker(point, {
      icon: L.divIcon({
        className: "route-pin route-pin--" + kind,
        html: "<span>" + (kind === "pickup" ? "P" : "D") + "</span>",
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      })
    }).addTo(leafletMap);
    const popup = document.createElement("strong");
    popup.textContent = (kind === "pickup" ? "Pickup · " : "Drop-off · ") + label;
    marker.bindPopup(popup);
    leafletLayers.push(marker);
    return marker;
  }

  function drawLeafletZone(zone, kind) {
    if (!zone || !Array.isArray(zone.boundary)) return;
    const layer = L.polygon(zone.boundary, {
      color: kind === "pickup" ? "#0e6b4d" : "#d87848",
      weight: 2,
      opacity: 0.82,
      fillOpacity: 0.11,
      dashArray: "5 4"
    }).addTo(leafletMap);
    leafletLayers.push(layer);
  }

  function renderLeaflet(data) {
    if (!leafletMap) return;
    clearLeaflet();
    const start = selectedPoint(data, "pickupCoordinates", "pickup");
    const end = selectedPoint(data, "dropoffCoordinates", "dropoff");
    if (!start || !end) {
      status.textContent = "Choose a listed place, use device location, or pin a point on the map.";
      return;
    }
    const first = makeLeafletMarker(start, "pickup", data.pickup || "Selected pickup");
    const last = makeLeafletMarker(end, "dropoff", data.dropoff || "Selected drop-off");
    drawLeafletZone(zoneFor(data, "pickup"), "pickup");
    drawLeafletZone(zoneFor(data, "dropoff"), "dropoff");
    const line = L.polyline([start, end], {
      color: "#718078",
      weight: 3,
      opacity: 0.72,
      dashArray: "8 8"
    }).addTo(leafletMap);
    leafletLayers.push(line);
    leafletMap.fitBounds(L.featureGroup([first, last, line].concat(leafletLayers.slice(2))).getBounds(), { padding: [30, 30], maxZoom: 14 });
    setStatus(data, false);
  }

  function googleMarker(point, kind, label) {
    const marker = new google.maps.Marker({
      map: googleMap,
      position: { lat: point[0], lng: point[1] },
      title: (kind === "pickup" ? "Pickup · " : "Drop-off · ") + label,
      label: kind === "pickup" ? "P" : "D"
    });
    googleLayers.push(marker);
    return marker;
  }

  function drawGoogleZone(zone, kind) {
    if (!zone || !Array.isArray(zone.boundary)) return;
    const polygon = new google.maps.Polygon({
      map: googleMap,
      paths: zone.boundary.map(point => ({ lat: point[0], lng: point[1] })),
      strokeColor: kind === "pickup" ? "#0e6b4d" : "#d87848",
      strokeOpacity: 0.85,
      strokeWeight: 2,
      fillColor: kind === "pickup" ? "#0e6b4d" : "#d87848",
      fillOpacity: 0.1
    });
    googleLayers.push(polygon);
  }

  function renderGoogle(data) {
    if (!googleMap) return;
    clearGoogle();
    const start = selectedPoint(data, "pickupCoordinates", "pickup");
    const end = selectedPoint(data, "dropoffCoordinates", "dropoff");
    if (!start || !end) {
      status.textContent = "Choose a listed place, use device location, or pin a point on the map.";
      return;
    }
    const first = googleMarker(start, "pickup", data.pickup || "Selected pickup");
    const last = googleMarker(end, "dropoff", data.dropoff || "Selected drop-off");
    drawGoogleZone(zoneFor(data, "pickup"), "pickup");
    drawGoogleZone(zoneFor(data, "dropoff"), "dropoff");

    const path = window.SKYROCKET_TRAFFIC_ROUTE && google.maps.geometry
      ? google.maps.geometry.encoding.decodePath(window.SKYROCKET_TRAFFIC_ROUTE)
      : null;
    const bounds = new google.maps.LatLngBounds();
    bounds.extend(first.getPosition());
    bounds.extend(last.getPosition());
    if (path && path.length > 1) {
      const line = new google.maps.Polyline({
        map: googleMap,
        path: path,
        strokeColor: "#0e6b4d",
        strokeOpacity: 0.9,
        strokeWeight: 5
      });
      googleLayers.push(line);
      path.forEach(point => bounds.extend(point));
    } else {
      const line = new google.maps.Polyline({
        map: googleMap,
        path: [first.getPosition(), last.getPosition()],
        strokeColor: "#718078",
        strokeOpacity: 0.72,
        strokeWeight: 3,
        icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 1, scale: 3 }, offset: "0", repeat: "12px" }]
      });
      googleLayers.push(line);
    }
    if (zoneFor(data, "pickup")) zoneFor(data, "pickup").boundary.forEach(point => bounds.extend({ lat: point[0], lng: point[1] }));
    if (zoneFor(data, "dropoff")) zoneFor(data, "dropoff").boundary.forEach(point => bounds.extend({ lat: point[0], lng: point[1] }));
    googleMap.fitBounds(bounds, 32);

    const traffic = window.SKYROCKET_TRAFFIC_DATA || {};
    setStatus(data, Boolean(window.SKYROCKET_TRAFFIC_ROUTE), traffic.distance_km, traffic.duration_minutes, traffic.dropoff_label);
  }

  function render(data) {
    if (mapMode === "google") renderGoogle(data);
    else if (mapMode === "leaflet") renderLeaflet(data);
  }

  window.updateRouteMap = options => {
    pendingOptions = options || {};
    render(pendingOptions);
  };

  window.setRouteMapPickingMode = enabled => {
    pickingDropoff = Boolean(enabled);
    canvas.style.cursor = pickingDropoff ? "crosshair" : "";
  };

  function selectedFromMap(lat, lon) {
    if (!pickingDropoff) return;
    pickingDropoff = false;
    canvas.style.cursor = "";
    if (typeof window.onRouteMapPointSelected === "function") {
      window.onRouteMapPointSelected(lat, lon);
    }
  }

  function initLeaflet() {
    if (mapMode === "leaflet") return;
    if (!window.L) {
      status.textContent = "The map could not load. Choose a listed place or try again later.";
      return;
    }
    mapMode = "leaflet";
    window.SKYROCKET_MAP_MODE = mapMode;
    const credit = document.getElementById("mapAttribution");
    if (credit) credit.textContent = "© OpenStreetMap contributors · Approximate route preview until Google Maps keys are configured.";
    leafletMap = L.map(canvas, { scrollWheelZoom: false }).setView([12.9716, 77.5946], 10);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    }).addTo(leafletMap);
    L.control.scale({ imperial: false, position: "bottomleft" }).addTo(leafletMap);
    leafletMap.on("click", event => selectedFromMap(event.latlng.lat, event.latlng.lng));
    if (pendingOptions) renderLeaflet(pendingOptions);
  }

  function initGoogleMaps() {
    if (googleMap) return;
    mapMode = "google";
    window.SKYROCKET_MAP_MODE = mapMode;
    const credit = document.getElementById("mapAttribution");
    if (credit) credit.textContent = "© Google Maps · Traffic-aware routes when routing is configured.";
    googleMap = new google.maps.Map(canvas, {
      center: { lat: 12.9716, lng: 77.5946 },
      zoom: 10,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true
    });
    googleMap.addListener("click", event => {
      if (event.latLng) selectedFromMap(event.latLng.lat(), event.latLng.lng());
    });
    if (pendingOptions) renderGoogle(pendingOptions);
  }

  window.initSkyrocketGoogleMap = initGoogleMaps;
  fetch("/api/map-config").then(response => response.json()).then(config => {
    if (!config.maps_js_key) {
      initLeaflet();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(config.maps_js_key) + "&callback=initSkyrocketGoogleMap&libraries=geometry&v=weekly";
    script.async = true;
    script.onerror = initLeaflet;
    script.onload = () => window.setTimeout(() => {
      if (!googleMap && mapMode === "") initLeaflet();
    }, 10000);
    document.head.appendChild(script);
    window.setTimeout(() => {
      if (!googleMap && mapMode === "") initLeaflet();
    }, 12000);
  }).catch(initLeaflet);
})();
