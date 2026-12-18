const form = document.getElementById("driverInterestForm");
const result = document.getElementById("driverInterestResult");

form.onsubmit = async event => {
  event.preventDefault();
  result.textContent = "";
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  const data = Object.fromEntries(new FormData(form));
  data.privacy_consent = data.privacy_consent === "true";
  try {
    const response = await fetch("/api/driver-interest", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "We couldn’t send your enquiry.");
    form.reset();
    result.textContent = body.message || "Thanks. Skyrocket Ride Services will contact you about the pilot invite.";
  } catch (error) {
    result.textContent = error.message || "We couldn’t send your enquiry. Call 9430357004.";
  } finally {
    button.disabled = false;
  }
};
