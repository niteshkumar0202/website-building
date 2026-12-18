const $ = id => document.getElementById(id);
let currentTab = "bookings";
let cache = { bookings: [], drivers: [], customers: [], driverLeads: [] };
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
const transitions = {
  requested: ["confirmed", "cancelled"],
  confirmed: ["cancelled"],
  driver_assigned: ["in_progress", "cancelled"],
  in_progress: ["completed"],
  completed: [],
  cancelled: []
};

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

function showDesk(isIn) {
  $("loginPanel").hidden = isIn;
  $("dashboard").hidden = !isIn;
  $("logout").hidden = !isIn;
}

async function loadAll() {
  try {
    $("dashError").textContent = "";
    [cache.bookings, cache.drivers, cache.customers, cache.driverLeads] = await Promise.all([
      api("/api/admin/bookings"), api("/api/admin/drivers"), api("/api/admin/customers"), api("/api/admin/driver-leads")
    ]);
    $("bookingCount").textContent = cache.bookings.length;
    $("driverCount").textContent = cache.drivers.length;
    $("customerCount").textContent = cache.customers.length;
    $("driverLeadCount").textContent = cache.driverLeads.length;
    render();
  } catch (error) {
    if (error.message.includes("sign-in")) showDesk(false);
    else $("dashError").textContent = error.message;
  }
}

function renderBookings(root) {
  if (!cache.bookings.length) {
    root.innerHTML = '<div class="empty-state"><strong>No ride requests yet</strong>New customer bookings will appear here.</div>';
    return;
  }
  root.innerHTML = `<div class="data-table-wrap"><table class="data-table"><thead><tr>
    <th>Request</th><th>Customer</th><th>Route</th><th>Schedule</th><th>Fare</th><th>Driver</th><th>Status / action</th>
  </tr></thead><tbody>${cache.bookings.map(booking => {
    const canAssign = !["in_progress", "completed", "cancelled"].includes(booking.status);
    const drivers = cache.drivers.filter(driver => driver.is_active && driver.vehicle_id && driver.trial.status !== "expired" &&
      (driver.status === "available" || driver.driver_id === booking.driver_id));
    const assignment = canAssign ? `<div class="operator-action-stack">
      <select class="row-select" data-driver="${booking.booking_id}" aria-label="Assign driver for ${esc(booking.booking_ref)}">
        <option value="">${booking.driver_id ? "Keep current driver" : "Choose driver"}</option>
        ${drivers.map(driver => `<option value="${driver.driver_id}" ${driver.driver_id === booking.driver_id ? "selected" : ""}>${esc(driver.full_name)} · ${esc(driver.registration_number || "vehicle")}</option>`).join("")}
      </select><button class="row-button assign" data-booking="${booking.booking_id}">${booking.driver_id ? "Save driver" : "Assign"}</button>
    </div>` : esc(booking.driver_name || "—");
    const options = transitions[booking.status] || [];
    const statusControl = options.length ? `<select class="row-select status-change" data-status="${booking.booking_id}" aria-label="Update ${esc(booking.booking_ref)} status">
      <option value="">Update status…</option>${options.map(status => `<option value="${status}">${status.replaceAll("_", " ")}</option>`).join("")}
    </select>` : "";
    return `<tr>
      <td><b>${esc(booking.booking_ref)}</b><br><small>${esc(booking.trip_type)} · ${esc(booking.cab_type)}</small></td>
      <td><b>${esc(booking.customer_name)}</b><br><small>${esc(booking.customer_phone)}</small></td>
      <td>${esc(booking.pickup_text)}<br>↓ ${esc(booking.dropoff_text)}</td>
      <td>${esc(booking.scheduled_at)}${booking.return_at ? `<br><small>Return ${esc(booking.return_at)}</small>` : ""}</td>
      <td><div class="fare-editor"><label><span class="sr-only">Final fare in rupees</span><input class="row-select fare-input" type="number" min="0" max="1000000" step="1" data-fare="${booking.booking_id}" value="${booking.final_fare_inr ?? ""}" placeholder="Final fare"></label><button class="row-button save-final" data-booking="${booking.booking_id}">Save fare</button><small>Estimate ₹${Number(booking.estimated_fare_inr || 0).toLocaleString("en-IN")}</small></div></td>
      <td>${booking.driver_id ? `<b>${esc(booking.driver_name)}</b><br><small>${esc(booking.registration_number || "")}</small>` : "—"}${assignment}</td>
      <td><span class="status-pill">${esc(booking.status.replaceAll("_", " "))}</span>${statusControl}</td>
    </tr>`;
  }).join("")}</tbody></table></div>`;

  root.querySelectorAll("tbody tr").forEach((row, index) => {
    const booking = cache.bookings[index];
    if (!booking || !Number.isFinite(Number(booking.pickup_lat)) || !Number.isFinite(Number(booking.pickup_lon)) ||
        !Number.isFinite(Number(booking.dropoff_lat)) || !Number.isFinite(Number(booking.dropoff_lon))) return;
    const cell = row.children[2];
    const details = document.createElement("small");
    details.textContent = "Zones: " + (booking.pickup_zone || "—") + " → " + (booking.dropoff_zone || "—");
    cell.append(document.createElement("br"), details, document.createElement("br"));
    const link = document.createElement("a");
    const target = new URL("https://www.google.com/maps/dir/");
    target.searchParams.set("api", "1");
    target.searchParams.set("origin", Number(booking.pickup_lat) + "," + Number(booking.pickup_lon));
    target.searchParams.set("destination", Number(booking.dropoff_lat) + "," + Number(booking.dropoff_lon));
    link.href = target.toString();
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open route in Google Maps";
    cell.append(link);
  });

  root.querySelectorAll(".save-final").forEach(button => button.onclick = async () => {
    const input = root.querySelector(`[data-fare="${button.dataset.booking}"]`);
    if (input.value === "") { $("dashError").textContent = "Enter the final fare in rupees."; return; }
    try {
      await api(`/api/admin/bookings/${button.dataset.booking}`, {
        method: "PATCH", body: JSON.stringify({ final_fare_inr: Number(input.value) })
      });
      await loadAll();
    } catch (error) { $("dashError").textContent = error.message; }
  });
  root.querySelectorAll(".assign").forEach(button => button.onclick = async () => {
    const select = root.querySelector(`[data-driver="${button.dataset.booking}"]`);
    if (!select?.value) { $("dashError").textContent = "Choose an available driver first."; return; }
    try {
      await api(`/api/admin/bookings/${button.dataset.booking}`, {
        method: "PATCH", body: JSON.stringify({ driver_id: Number(select.value) })
      });
      await loadAll();
    } catch (error) { $("dashError").textContent = error.message; }
  });
  root.querySelectorAll(".status-change").forEach(select => select.onchange = async () => {
    if (!select.value) return;
    try {
      await api(`/api/admin/bookings/${select.dataset.status}`, {
        method: "PATCH", body: JSON.stringify({ status: select.value })
      });
      await loadAll();
    } catch (error) { $("dashError").textContent = error.message; }
  });
}

function renderDrivers(root) {
  root.innerHTML = `<div class="dashboard-toolbar"><button class="outline-button" id="addDriver">＋ Add driver</button></div>${cache.drivers.length ? `
    <div class="data-table-wrap"><table class="data-table"><thead><tr><th>Driver</th><th>Contact</th><th>Licence</th><th>Vehicle</th><th>Free trial</th><th>Status</th><th>Availability</th><th>Driver sign-in</th></tr></thead><tbody>
      ${cache.drivers.map(driver => `<tr><td><b>${esc(driver.full_name)}</b><br><small>${esc(driver.employment_type)}</small></td>
      <td>${esc(driver.phone_e164)}</td><td>${esc(driver.license_number)}<br><small>Expires ${esc(driver.license_expiry || "not recorded")}</small></td>
      <td>${esc(driver.registration_number || "—")}<br><small>${esc(driver.make_model || "vehicle not added")}</small></td>
      <td>${driver.trial.status === "not_enrolled" ? `<button class="row-button enroll-trial" data-id="${driver.driver_id}" ${driver.is_active ? "" : "disabled"}>Enroll in offer</button>` : driver.trial.status === "ready" ? "Starts at first sign-in" : driver.trial.status === "active" ? `Free through ${esc(formatTrialDate(driver.trial.ends_at))}` : `Ended ${esc(formatTrialDate(driver.trial.ends_at))} · paused`}</td>
      <td><span class="status-pill">${esc(driver.status.replaceAll("_", " "))}</span></td><td>${driver.status === "on_trip" ? "Managed by ride status" : `<select class="row-select driver-status" data-id="${driver.driver_id}">
        ${["available", "offline", "inactive"].map(status => `<option ${status === driver.status ? "selected" : ""} value="${status}">${status}</option>`).join("")}</select>`}</td><td><button class="row-button driver-code" data-id="${driver.driver_id}" ${driver.is_active ? "" : "disabled"}>${driver.access_configured ? "Reset code" : "Create code"}</button></td></tr>`).join("")}
    </tbody></table></div>` : '<div class="empty-state"><strong>No drivers added</strong>Add a driver and optional vehicle to begin assigning bookings.</div>'}`;
  $("addDriver").onclick = openDriverModal;
  root.querySelectorAll(".driver-code").forEach(button => button.onclick = async () => {
    try {
      const result = await api(`/api/admin/drivers/${button.dataset.id}/access-code`, { method: "POST", body: "{}" });
      showDriverCode(result.access_code, "Driver sign-in code");
    } catch (error) { $("dashError").textContent = error.message; }
  });
  root.querySelectorAll(".enroll-trial").forEach(button => button.onclick = async () => {
    button.disabled = true;
    try {
      await api(`/api/admin/drivers/${button.dataset.id}/trial`, { method: "POST", body: "{}" });
      await loadAll();
    } catch (error) { $("dashError").textContent = error.message; button.disabled = false; }
  });
  root.querySelectorAll(".driver-status").forEach(select => select.onchange = async () => {
    try {
      await api(`/api/admin/drivers/${select.dataset.id}`, { method: "PATCH", body: JSON.stringify({ status: select.value }) });
      await loadAll();
    } catch (error) { $("dashError").textContent = error.message; }
  });
}

function formatTrialDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(date);
}

function renderDriverLeads(root) {
  if (!cache.driverLeads.length) {
    root.innerHTML = '<div class="empty-state"><strong>No driver enquiries yet</strong>New pilot invite requests from the driver page will appear here.</div>';
    return;
  }
  root.innerHTML = `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Driver</th><th>Contact</th><th>Cab / vehicle</th><th>Area</th><th>Received</th><th>Follow-up</th></tr></thead><tbody>
    ${cache.driverLeads.map(lead => `<tr><td><b>${esc(lead.full_name)}</b><br><small>Enquiry #${Number(lead.lead_id)}</small></td><td><a href="tel:${esc(String(lead.phone_e164).replace(/[^+\d]/g, ""))}">${esc(lead.phone_e164)}</a></td><td>${esc(lead.vehicle_type.toUpperCase())}<br><small>${esc(lead.vehicle_status.replaceAll("_", " "))}</small></td><td>${esc(lead.area)}</td><td>${esc(formatTrialDate(lead.created_at))}</td><td><select class="row-select driver-lead-status" data-id="${Number(lead.lead_id)}">${[["new","New"],["contacted","Contacted"],["invited","Invited"],["closed","Closed"]].map(([value,label]) => `<option value="${value}" ${lead.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></td></tr>`).join("")}
    </tbody></table></div>`;
  root.querySelectorAll(".driver-lead-status").forEach(select => select.onchange = async () => {
    try {
      await api(`/api/admin/driver-leads/${select.dataset.id}`, { method: "PATCH", body: JSON.stringify({ status: select.value }) });
      await loadAll();
    } catch (error) { $("dashError").textContent = error.message; }
  });
}

function openDriverModal() {
  $("driverModalTitle").textContent = "New driver";
  $("driverForm").hidden = false;
  $("driverCodePanel").hidden = true;
  $("driverAccessCode").textContent = "";
  $("driverError").textContent = "";
  $("driverModal").hidden = false;
}

function showDriverCode(code, title) {
  $("driverModalTitle").textContent = title;
  $("driverForm").hidden = true;
  $("driverAccessCode").textContent = code;
  $("copyCodeMessage").textContent = "";
  $("driverCodePanel").hidden = false;
  $("driverModal").hidden = false;
}

function renderCustomers(root) {
  root.innerHTML = cache.customers.length ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>First seen</th><th>Status</th></tr></thead><tbody>
    ${cache.customers.map(customer => `<tr><td><b>${esc(customer.full_name)}</b></td><td>${esc(customer.phone_e164)}</td><td>${esc(customer.email || "—")}</td><td>${esc(customer.created_at)}</td><td><span class="status-pill">${customer.is_active ? "active" : "inactive"}</span></td></tr>`).join("")}
  </tbody></table></div>` : '<div class="empty-state"><strong>No customers yet</strong>Customers are added automatically with their first booking.</div>';
}

function render() {
  const root = $("dashContent");
  if (currentTab === "bookings") renderBookings(root);
  else if (currentTab === "drivers") renderDrivers(root);
  else if (currentTab === "driver-leads") renderDriverLeads(root);
  else renderCustomers(root);
}

document.querySelectorAll(".dash-tabs button").forEach(button => button.onclick = () => {
  document.querySelectorAll(".dash-tabs button").forEach(tab => tab.classList.remove("active"));
  button.classList.add("active");
  currentTab = button.dataset.tab;
  render();
});
$("refresh").onclick = loadAll;
$("loginForm").onsubmit = async event => {
  event.preventDefault(); $("loginError").textContent = "";
  try {
    await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: $("adminPassword").value }) });
    $("adminPassword").value = ""; showDesk(true); await loadAll();
  } catch (error) { $("loginError").textContent = error.message; }
};
$("logout").onclick = async () => { await api("/api/admin/logout", { method: "POST", body: "{}" }); showDesk(false); };
$("closeModal").onclick = () => { $("driverModal").hidden = true; $("driverAccessCode").textContent = ""; };
$("driverModal").onclick = event => { if (event.target === $("driverModal")) { $("driverModal").hidden = true; $("driverAccessCode").textContent = ""; } };
$("driverForm").onsubmit = async event => {
  event.preventDefault(); $("driverError").textContent = "";
  const form = event.currentTarget;
  try {
    const result = await api("/api/admin/drivers", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    form.reset(); await loadAll(); showDriverCode(result.access_code, "Driver sign-in code");
  } catch (error) { $("driverError").textContent = error.message; }
};
$("copyDriverCode").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("driverAccessCode").textContent);
    $("copyCodeMessage").textContent = "Copied. Share it with the driver out of band.";
  } catch { $("copyCodeMessage").textContent = "Select and copy the code above."; }
};
api("/api/admin/bookings").then(() => { showDesk(true); loadAll(); }).catch(() => showDesk(false));
