export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { dealerId, name, email, phone, message, subject, preferredContact } = req.body || {};
  const telnyxApiKey = process.env.TELNYX_API_KEY;
  const telnyxFromNumber = process.env.TELNYX_FROM_NUMBER;
  const notificationPhone = process.env.NOTIFICATION_PHONE;
  const notificationEmail = process.env.NOTIFICATION_EMAIL;
  const resendApiKey = process.env.RESEND_API_KEY;
  const resendFromEmail = process.env.RESEND_FROM_EMAIL;

  if (!dealerId || !telnyxApiKey || !telnyxFromNumber || !notificationPhone) {
    return res.status(500).json({ error: "Missing Telnyx or dealership notification configuration" });
  }
  if (notificationEmail && (!resendApiKey || !resendFromEmail)) {
    return res.status(500).json({ error: "Email notification is enabled but Resend is not configured" });
  }

  const escapeHtml = (value) => String(value || "N/A").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  try {
    const managerSmsPayload = {
      from: telnyxFromNumber,
      to: notificationPhone,
      text: `New contact form for dealer ${dealerId}\nName: ${name || "N/A"}\nEmail: ${email || "N/A"}\nPhone: ${phone || "N/A"}\nSubject: ${subject || "N/A"}\nPreferred: ${preferredContact || "N/A"}\nMessage: ${message || "N/A"}`
    };
    const customerPhone = phone ? (String(phone).startsWith("+") ? phone : (String(phone).replace(/\D/g, "").startsWith("1") ? `+${String(phone).replace(/\D/g, "")}` : `+1${String(phone).replace(/\D/g, "")}`)) : "";
    const customerSmsPayload = {
      from: telnyxFromNumber,
      to: customerPhone,
      text: `Thanks ${name || "for contacting us"} — we received your message and the dealership team will be in touch shortly.`
    };

    const smsResponse = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${telnyxApiKey}` },
      body: JSON.stringify(managerSmsPayload)
    });
    const smsData = await smsResponse.json();

    const customerSmsResponse = customerPhone ? await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${telnyxApiKey}` },
      body: JSON.stringify(customerSmsPayload)
    }) : null;
    const customerSmsData = customerSmsResponse ? await customerSmsResponse.json() : null;

    const emailResponse = notificationEmail ? await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${resendApiKey}` },
      body: JSON.stringify({
        from: resendFromEmail,
        to: [notificationEmail],
        subject: `New Contact Form - ${subject || "General Inquiry"}`,
        text: `New contact form submission\nDealer: ${dealerId}\nName: ${name || "N/A"}\nEmail: ${email || "N/A"}\nPhone: ${phone || "N/A"}\nSubject: ${subject || "N/A"}\nPreferred contact: ${preferredContact || "N/A"}\n\nMessage:\n${message || "No message"}`,
        html: `<h2>New contact form submission</h2><p><strong>Dealer:</strong> ${escapeHtml(dealerId)}</p><p><strong>Name:</strong> ${escapeHtml(name)}</p><p><strong>Email:</strong> ${escapeHtml(email)}</p><p><strong>Phone:</strong> ${escapeHtml(phone)}</p><p><strong>Subject:</strong> ${escapeHtml(subject)}</p><p><strong>Preferred contact:</strong> ${escapeHtml(preferredContact)}</p><p><strong>Message:</strong><br>${escapeHtml(message)}</p>`
      })
    }) : null;
    const emailData = emailResponse ? await emailResponse.json() : null;

    const smsSuccess = smsResponse.ok && (!customerSmsResponse || customerSmsResponse.ok);
    const emailSuccess = !emailResponse || emailResponse.ok;
    const responseDetails = {
      sms: { status: smsResponse.status, body: smsData },
      customerSms: customerSmsResponse ? { status: customerSmsResponse.status, body: customerSmsData } : { status: "not-requested" },
      email: emailResponse ? { status: emailResponse.status, body: emailData } : { status: "not-configured" }
    };

    if (!smsSuccess || !emailSuccess) {
      console.error("Contact notification failure", JSON.stringify(responseDetails));
      return res.status(500).json({ error: "Failed to send notification", smsSuccess, emailSuccess });
    }

    return res.status(200).json({ success: true, message: "Telnyx SMS and Resend email notifications processed", smsSuccess, emailSuccess });
  } catch (error) {
    console.error("Contact notification error:", error);
    return res.status(500).json({ error: "Failed to send notification" });
  }
}
