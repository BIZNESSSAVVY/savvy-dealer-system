const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});

const text = (value, max = 1000) => typeof value === "string" ? value.trim().slice(0, max) : "";
const digits = (value) => text(value, 40).replace(/\D/g, "");
const e164 = (value) => {
  const raw = text(value, 40);
  const number = digits(raw);
  if (number.length < 10 || number.length > 15) return "";
  return raw.startsWith("+") ? `+${number}` : (number.startsWith("1") ? `+${number}` : `+1${number}`);
};
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

async function sendSms(to, from, message, apiKey) {
  const response = await fetch("https://api.telnyx.com/v2/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to, text: message })
  });
  if (!response.ok) throw new Error(`Telnyx request failed with status ${response.status}`);
}

async function sendEmail(to, from, subject, html, apiKey) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to: [to], subject, html })
  });
  if (!response.ok) throw new Error(`Resend request failed with status ${response.status}`);
}

export const handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch { return json(400, { error: "Invalid request body" }); }

  const dealerId = text(body.dealerId, 128);
  const name = text(body.name, 120);
  const email = text(body.email, 254);
  const phone = e164(body.phone);
  const subject = text(body.subject, 160);
  const message = text(body.message, 3000);
  const preferredContact = text(body.preferredContact, 40);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) || !name || (!email && !phone) || !message) {
    return json(400, { error: "A valid dealership, name, contact method, and message are required." });
  }

  const telnyxApiKey = process.env.TELNYX_API_KEY;
  const telnyxFromNumber = process.env.TELNYX_FROM_NUMBER;
  const notificationPhone = e164(process.env.NOTIFICATION_PHONE);
  const notificationEmail = text(process.env.NOTIFICATION_EMAIL, 254);
  const resendApiKey = process.env.RESEND_API_KEY;
  const resendFromEmail = text(process.env.RESEND_FROM_EMAIL, 254);
  if (!telnyxApiKey || !telnyxFromNumber || !notificationPhone) {
    return json(503, { error: "SMS notifications are not configured yet." });
  }
  const customerWantsEmail = Boolean(email && preferredContact.toLowerCase() === "email");
  if ((notificationEmail || customerWantsEmail) && (!resendApiKey || !resendFromEmail)) {
    return json(503, { error: "Email notifications are enabled but Resend is not configured." });
  }

  try {
    const smsTasks = [
      sendSms(notificationPhone, telnyxFromNumber,
        `New contact request for dealership ${dealerId}.\nName: ${name}\nPhone: ${phone || "Not provided"}\nEmail: ${email || "Not provided"}\nSubject: ${subject || "General inquiry"}\nPreferred contact: ${preferredContact || "Not specified"}\nMessage: ${message}`, telnyxApiKey)
    ];
    if (phone && /^(text|sms)$/i.test(preferredContact)) smsTasks.push(sendSms(phone, telnyxFromNumber,
      `Thanks ${name}. We received your message and the dealership team will be in touch shortly.`, telnyxApiKey));
    const emailTasks = [];
    if (notificationEmail) emailTasks.push(sendEmail(notificationEmail, resendFromEmail, `New contact request — ${subject || "General inquiry"}`,
      `<h2>New contact request</h2><p><b>Dealership:</b> ${escapeHtml(dealerId)}</p><p><b>Name:</b> ${escapeHtml(name)}</p><p><b>Email:</b> ${escapeHtml(email)}</p><p><b>Phone:</b> ${escapeHtml(phone)}</p><p><b>Subject:</b> ${escapeHtml(subject)}</p><p><b>Preferred contact:</b> ${escapeHtml(preferredContact)}</p><p><b>Message:</b><br>${escapeHtml(message)}</p>`, resendApiKey));
    if (customerWantsEmail) emailTasks.push(sendEmail(email, resendFromEmail, `We received your message — ${subject || "General inquiry"}`,
      `<p>Hi ${escapeHtml(name)},</p><p>Thank you for contacting the dealership. We received your message and the team will follow up using your preferred contact method.</p>`, resendApiKey));
    await Promise.all([...smsTasks, ...emailTasks]);
    return json(200, { success: true, message: "Contact notifications sent." });
  } catch (error) {
    console.error("Contact notification delivery failed:", error instanceof Error ? error.message : "Unknown error");
    return json(502, { error: "A notification could not be delivered. The contact request itself remains saved." });
  }
};
