const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});
const text = (value, max = 120) => typeof value === "string" ? value.trim().slice(0, max) : "";
const phone = (value) => {
  const raw = text(value, 40);
  const number = raw.replace(/\D/g, "");
  if (number.length < 10 || number.length > 15) return "";
  return raw.startsWith("+") ? `+${number}` : (number.startsWith("1") ? `+${number}` : `+1${number}`);
};

export const handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch { return json(400, { error: "Invalid request body" }); }

  const dealerId = text(body.dealerId, 128);
  const applicantPhone = phone(body.mobilePhone);
  const applicantEmail = text(body.email, 254);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) || body.consentAcknowledged !== true) {
    return json(400, { error: "A valid dealership and applicant consent are required." });
  }

  const telnyxApiKey = process.env.TELNYX_API_KEY;
  const telnyxFromNumber = process.env.TELNYX_FROM_NUMBER;
  const notificationPhone = phone(process.env.NOTIFICATION_PHONE);
  const notificationEmail = text(process.env.NOTIFICATION_EMAIL, 254);
  const resendApiKey = process.env.RESEND_API_KEY;
  const resendFromEmail = text(process.env.RESEND_FROM_EMAIL, 254);
  if (!telnyxApiKey || !telnyxFromNumber || !notificationPhone) {
    return json(503, { error: "SMS notifications are not configured yet." });
  }
  if ((notificationEmail || applicantEmail) && (!resendApiKey || !resendFromEmail)) {
    return json(503, { error: "Email notifications are enabled but Resend is not configured." });
  }

  try {
    const smsTasks = [
      fetch("https://api.telnyx.com/v2/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${telnyxApiKey}` },
        body: JSON.stringify({
          from: telnyxFromNumber,
          to: notificationPhone,
          text: `A financing application was submitted for dealership ${dealerId}. Sign in to the secure dealership dashboard to review it.`
        })
      }).then((response) => { if (!response.ok) throw new Error(`Telnyx failed: ${response.status}`); })
    ];
    if (applicantPhone && body.textConsentAcknowledged === true) smsTasks.push(
      fetch("https://api.telnyx.com/v2/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${telnyxApiKey}` },
        body: JSON.stringify({
          from: telnyxFromNumber,
          to: applicantPhone,
          text: "Thank you. We received your financing application. The dealership team will contact you about next steps."
        })
      }).then((response) => { if (!response.ok) throw new Error(`Applicant SMS failed: ${response.status}`); })
    );
    const emailTasks = [];
    if (notificationEmail) emailTasks.push(
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendApiKey}` },
        body: JSON.stringify({
          from: resendFromEmail,
          to: [notificationEmail],
          subject: "New financing application received",
          text: `A financing application was submitted for dealership ${dealerId}. Sign in to the secure dealership dashboard to review it. This notification intentionally contains no applicant identity, Social Security number, date of birth, driver's license, bank, or financial details.`
        })
      }).then((response) => { if (!response.ok) throw new Error(`Manager email failed: ${response.status}`); })
    );
    if (applicantEmail) emailTasks.push(
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendApiKey}` },
        body: JSON.stringify({
          from: resendFromEmail,
          to: [applicantEmail],
          subject: "We received your financing application",
          text: "Thank you. We received your financing application. The dealership team will contact you about next steps. For your privacy, this email does not contain a copy of your application or any sensitive identity or financial information."
        })
      }).then((response) => { if (!response.ok) throw new Error(`Applicant email failed: ${response.status}`); })
    );
    await Promise.all([...smsTasks, ...emailTasks]);
    return json(200, { success: true, message: "Financing notifications sent." });
  } catch (error) {
    console.error("Financing notification delivery failed:", error instanceof Error ? error.message : "Unknown error");
    return json(502, { error: "A notification could not be delivered. The application itself remains saved securely." });
  }
};
