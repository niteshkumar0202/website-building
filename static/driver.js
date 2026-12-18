const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
let refreshTimer = null;

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw Error(data.error || "Request failed");
  return data;
}

function setSignedIn(signedIn) {
  $("loginPanel").hidden = signedIn;
  $("rideDesk").hidden = !signedIn;
  $("logout").hidden = !signedIn;
  if (signedIn && !refreshTimer) refreshTimer = setInterval(loadRides, 30000);
  if (!signedIn && refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
}

function dateLabel(value) {
  const raw = String(value || "");
  const istValue = /(?:Z|[+-]\d{2}:\d{2})$/.test(raw) ? raw : raw.replace(" ", "T") + "+05:30";
  const date = new Date(istValue);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata"
  }).format(date);
}

function renderTrialNotice(trial) {
  const notice = $("trialNotice");
  notice.hidden = true;
  notice.replaceChildren();
  $("refresh").hidden = false;
  if (!trial || trial.status === "not_enrolled") return;
  notice.hidden = false;
  if (trial.status === "active") {
    notice.innerHTML = `<b>Your two-month free driver desk trial is active.</b><span>Started ${esc(dateLabel(trial.started_at))} · free through ${esc(dateLabel(trial.ends_at))}. No automatic payment will be taken.</span>`;
  } else if (trial.status === "expired") {
    notice.innerHTML = `<b>Your free driver desk trial has ended.</b><span>No new trips can be assigned after ${esc(dateLabel(trial.ends_at))}. Active rides already assigned remain available to complete. Call <a href="tel:9430357004">9430357004</a> to discuss continuing. No automatic payment was taken.</span>`;
  } else if (trial.status === "ready") {
    notice.innerHTML = "<b>Your free two-month period will start at your first successful sign-in.</b>";
  }
}

function routeUrl(ride) {
  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  const hasCoordinates = [ride.pickup_lat, ride.pickup_lon, ride.dropoff_lat, ride.dropoff_lon]
    .every(value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)));
  url.searchParams.set("origin", hasCoordinates ? `${ride.pickup_lat},${ride.pickup_lon}` : ride.pickup_text);
  url.searchParams.set("destination", hasCoordinates ? `${ride.dropoff_lat},${ride.dropoff_lon}` : ride.dropoff_text);
  url.searchParams.set("travelmode", "driving");
  return url.toString();
}

function renderRides(rides, trialStatus = null) {
  const root = $("rideList");
  if (!rides.length) {
    root.innerHTML = trialStatus === "expired"
      ? '<div class="empty-state"><strong>No active rides assigned</strong>New trip assignments are paused. Call Skyrocket Ride Services at 9430357004 to discuss continued access.</div>'
      : '<div class="empty-state"><strong>No active rides assigned</strong>When the operator assigns you a ride, it will appear here.</div>';
    return;
  }
  root.innerHTML = rides.map(ride => {
    const nextStatus = ride.status === "driver_assigned" ? "in_progress" : "completed";
    const actionText = ride.status === "driver_assigned" ? "Start this ride" : "Complete this ride";
    const route = routeUrl(ride);
    const customerPhone = String(ride.customer_phone || "").replace(/[^+\d]/g, "");
    return `<article class="driver-ride-card">
      <div class="driver-ride-heading"><div><span class="kicker">${esc(ride.booking_ref)}</span><h2>${esc(ride.customer_name)}</h2></div><span class="status-pill">${esc(ride.status.replaceAll("_", " "))}</span></div>
      <div class="driver-ride-schedule"><span>Pickup</span><b>${esc(dateLabel(ride.scheduled_at))}</b>${ride.return_at ? `<span>Return date</span><b>${esc(ride.return_at)}</b>` : ""}</div>
      <div class="driver-route"><div class="driver-route-stop"><i></i><span><small>PICK UP</small><b>${esc(ride.pickup_text)}</b></span></div><div class="driver-route-line"></div><div class="driver-route-stop driver-route-stop--end"><i></i><span><small>DROP OFF</small><b>${esc(ride.dropoff_text)}</b></span></div></div>
      <div class="driver-ride-meta">${esc(ride.trip_type)} · ${esc(ride.cab_type)}${ride.registration_number ? ` · ${esc(ride.registration_number)}` : ""}${ride.make_model ? ` · ${esc(ride.make_model)}` : ""}</div>
      <div class="driver-customer"><div><small>PASSENGER</small><b>${esc(ride.customer_name)}</b><a href="tel:${esc(customerPhone)}">${esc(ride.customer_phone)}</a></div><a class="map-button" href="${esc(route)}" target="_blank" rel="noopener noreferrer">Open route in Maps ↗</a></div>
      ${ride.customer_note ? `<div class="driver-note"><small>BOOKING NOTE</small><p>${esc(ride.customer_note)}</p></div>` : ""}
      <button class="submit-button driver-status-action" data-id="${Number(ride.booking_id)}" data-status="${nextStatus}">${actionText} <span>→</span></button>
    </article>`;
  }).join("");
  root.querySelectorAll(".driver-status-action").forEach(button => button.onclick = async () => {
    button.disabled = true;
    $("driverError").textContent = "";
    try {
      await api(`/api/driver/bookings/${button.dataset.id}`, {
        method: "PATCH", body: JSON.stringify({ status: button.dataset.status })
      });
      await loadRides();
    } catch (error) {
      $("driverError").textContent = error.message;
      button.disabled = false;
    }
  });
}

async function loadRides() {
  try {
    $("driverError").textContent = "";
    const profile = await api("/api/driver/profile");
    setSignedIn(true);
    renderTrialNotice(profile.trial);
    renderRides(await api("/api/driver/assignments"), profile.trial?.status);
  } catch (error) {
    if (error.message.includes("sign-in")) setSignedIn(false);
    else $("driverError").textContent = error.message;
  }
}

$("loginForm").onsubmit = async event => {
  event.preventDefault();
  $("loginError").textContent = "";
  const button = event.currentTarget.querySelector("button[type=submit],button:not([type])");
  button.disabled = true;
  try {
    await api("/api/driver/login", { method: "POST", body: JSON.stringify({
      phone: $("phone").value.trim(), access_code: $("accessCode").value.trim()
    }) });
    $("accessCode").value = "";
    setSignedIn(true);
    await loadRides();
  } catch (error) {
    $("loginError").textContent = error.message;
  } finally { button.disabled = false; }
};

$("refresh").onclick = loadRides;
$("logout").onclick = async () => {
  await api("/api/driver/logout", { method: "POST", body: "{}" });
  $("rideList").replaceChildren();
  setSignedIn(false);
};
loadRides();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
