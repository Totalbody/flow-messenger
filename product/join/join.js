const form = document.querySelector("#trial-enquiry");
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const details = Array.from(new FormData(form), ([label, value]) => `${label}: ${String(value).trim()}`);
  const subject = encodeURIComponent("Flow Messenger free trial");
  const body = encodeURIComponent(details.join("\r\n") + "\r\n\r\nI’d like to start a 14-day free trial of Flow Messenger for our clinic.");
  window.location.href = `mailto:support@flowforms.nz?subject=${subject}&body=${body}`;
});
