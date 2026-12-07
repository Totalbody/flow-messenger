const form = document.querySelector("#pilot-enquiry");
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const details = Array.from(new FormData(form), ([label, value]) => `${label}: ${String(value).trim()}`);
  const subject = encodeURIComponent("Flow Messenger clinic pilot");
  const body = encodeURIComponent(details.join("\r\n") + "\r\n\r\nI’d like help getting Flow Messenger set up for our clinic.");
  window.location.href = `mailto:support@flowforms.nz?subject=${subject}&body=${body}`;
});
