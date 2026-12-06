const $ = id => document.getElementById(id);
const coords = window.SKYROCKET_COORDS || {};
let trip = "airport";
let car = "sedan";
const airportName = "Kempegowda International Airport";
const vehicles = {
  sedan: { name: "Comfort · Sedan", base: 100, cityPerKm: 24, outPerKm: 14 },
  suv: { name: "Family · SUV", base: 115, cityPerKm: 28, outPerKm: 19 },
  ev: { name: "Electric · Sedan", base: 100, cityPerKm: 24, outPerKm: 15 }
};

function approxDistance(from, to) {
  const trafficRoute = window.SKYROCKET_ROUTE_DISTANCE;
  if (trafficRoute && trafficRoute.from === from && trafficRoute.to === to) return trafficRoute.km;
  if (!coords[from] || !coords[to]) return 12;
  const radians = value => value * Math.PI / 180;
  const [lat1, lon1] = coords[from];
  const [lat2, lon2] = coords[to];
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.max(3, Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.28));
}

function estimate() {
  const pickup = $("pickup").value.trim();
  let dropoff = $("dropoff").value.trim();
  if (trip === "airport" && !window.SKYROCKET_CUSTOM_DROPOFF && !pickup.toLowerCase().includes("airport") && !dropoff.toLowerCase().includes("airport")) {
    dropoff = airportName;
    $("dropoff").value = dropoff;
  }

  const km = approxDistance(pickup, dropoff);
  const routeDistance = window.SKYROCKET_ROUTE_DISTANCE;
  const liveRoute = routeDistance && routeDistance.from === pickup && routeDistance.to === dropoff;
  const vehicle = vehicles[car];
  let fare;
  let note;
  if (trip === "outstation") {
    const returnTrip = Boolean($("returnDate").value);
    const billedKm = returnTrip ? Math.max(300, km * 2) : Math.max(300, km);
    fare = billedKm * vehicle.outPerKm + 400 + (car === "suv" ? 250 : 120);
    note = `${billedKm} km billed · driver allowance included · tolls extra`;
    $("distanceText").textContent = `${km} km${returnTrip ? " each way · return trip" : " one way"}`;
  } else {
    fare = vehicle.base + Math.max(0, km - 4) * vehicle.cityPerKm;
    if (trip === "airport") {
      fare += 120;
      note = "Includes estimated airport toll · final fare may vary";
    } else {
      note = "Final fare depends on traffic and availability";
    }
    $("distanceText").textContent = `About ${km} km`;
  }

  $("price").textContent = `₹${Math.round(fare).toLocaleString("en-IN")}`;
  if (liveRoute) {
    note += " · traffic-aware route";
    if (trip !== "outstation") $("distanceText").textContent = Number(km).toFixed(1) + " km · road route";
  }
  $("priceNote").textContent = note;
  $("fromText").textContent = pickup || "Choose pickup";
  $("toText").textContent = dropoff || "Choose destination";
  $("tripText").textContent = trip === "local" ? "Local ride" : trip === "airport" ? "Airport transfer" : "Outstation";
  $("carText").textContent = vehicle.name;
  window.updateRouteMap?.({ pickup, dropoff, tripType: trip, returnTrip: Boolean($("returnDate").value) });
  return { pickup, dropoff, km, fare: Math.round(fare) };
}

function localDate(value) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function localTime(value) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(11, 16);
}

function setScheduleDefaults() {
  const now = new Date();
  const nextSlot = new Date(now.getTime() + 60 * 60 * 1000);
  if (nextSlot.getMinutes() > 0) nextSlot.setHours(nextSlot.getHours() + 1, 0, 0, 0);
  else nextSlot.setMinutes(0, 0, 0);
  $("date").min = localDate(now);
  $("date").value = localDate(nextSlot);
  $("time").value = localTime(nextSlot);
  updateReturnMinimum();
}

function updateReturnMinimum() {
  const pickupDate = $("date").value;
  if (!pickupDate) return;
  const nextDay = new Date(`${pickupDate}T12:00:00`);
  nextDay.setDate(nextDay.getDate() + 1);
  const minimum = localDate(nextDay);
  $("returnDate").min = minimum;
  if ($("returnDate").value && $("returnDate").value < minimum) $("returnDate").value = "";
}

function chooseTrip(button) {
  document.querySelectorAll(".trip-switch button").forEach(item => item.classList.toggle("active", item === button));
  trip = button.dataset.trip;
  $("returnField").hidden = trip !== "outstation";
  if (trip === "airport" && !$("pickup").value.toLowerCase().includes("airport") && !$("dropoff").value.toLowerCase().includes("airport")) {
    $("dropoff").value = airportName;
  }
  estimate();
}

document.querySelectorAll(".trip-switch button").forEach(button => button.addEventListener("click", () => chooseTrip(button)));
document.querySelectorAll(".vehicle").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll(".vehicle").forEach(item => item.classList.toggle("active", item === button));
  car = button.dataset.car;
  estimate();
}));
["pickup", "dropoff", "returnDate"].forEach(id => $(id).addEventListener("input", estimate));
$("date").addEventListener("change", () => { updateReturnMinimum(); estimate(); });
$("swap").addEventListener("click", () => {
  const pickup = $("pickup").value;
  $("pickup").value = $("dropoff").value;
  $("dropoff").value = pickup;
  estimate();
});

setScheduleDefaults();
$("bookingForm").addEventListener("submit", async event => {
  event.preventDefault();
  const result = $("bookingResult");
  const submit = event.currentTarget.querySelector("button[type='submit']");
  result.className = "booking-result show";
  result.textContent = "Sending your booking request…";
  if (submit) submit.disabled = true;

  const estimateResult = estimate();
  const body = {
    customer_name: $("customerName").value.trim(),
    phone: $("phone").value.trim(),
    email: $("email").value.trim(),
    pickup: estimateResult.pickup,
    dropoff: estimateResult.dropoff,
    trip_type: trip,
    cab_type: car,
    scheduled_at: `${$("date").value}T${$("time").value}`,
    return_at: $("returnDate").value || null,
    distance_km: estimateResult.km,
    estimate_inr: estimateResult.fare,
    privacy_consent: $("privacyConsent").checked
  };

  try {
    const response = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Could not save your request.");
    const arrivalText = data.dropoff_time ? " · Traffic-aware drop-off around " + new Date(data.dropoff_time).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "";
    result.innerHTML = `<strong>Request received · ${data.booking_ref}</strong><br>Estimated fare: ₹${Number(data.estimated_fare_inr).toLocaleString("en-IN")}${arrivalText} · The operator will confirm your ride.<br><a class="track-result-link" href="/track?ref=${encodeURIComponent(data.booking_ref)}">Track this booking →</a>`;
    event.currentTarget.reset();
    trip = "airport";
    car = "sedan";
    document.querySelectorAll(".trip-switch button").forEach(button => button.classList.toggle("active", button.dataset.trip === trip));
    document.querySelectorAll(".vehicle").forEach(button => button.classList.toggle("active", button.dataset.car === car));
    $("returnField").hidden = true;
    setScheduleDefaults();
    estimate();
  } catch (error) {
    result.classList.add("error");
    result.textContent = `${error.message} Please try again.`;
  } finally {
    if (submit) submit.disabled = false;
  }
});

estimate();
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
