// api/send-contact.js
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { dealerId, name, email, phone, message, subject, preferredContact } = req.body;

  const telnyxApiKey = process.env.TELNYX_API_KEY;
  const telnyxFromNumber = process.env.TELNYX_FROM_NUMBER;
  const clicksUsername = process.env.CLICKSEND_USERNAME;
  const clicksApiKey = process.env.CLICKSEND_API_KEY;
  const notificationPhone = process.env.NOTIFICATION_PHONE;
  const notificationEmail = process.env.NOTIFICATION_EMAIL; // Updated to use environment variable

  if (!dealerId || !telnyxApiKey || !telnyxFromNumber || !notificationPhone) {
    return res.status(500).json({ error: "Missing environment variables" });
  }

  try {
    const authString = clicksUsername && clicksApiKey ? Buffer.from(`${clicksUsername}:${clicksApiKey}`).toString('base64') : null;

    // Telnyx SMS to the dealership, plus an acknowledgement to the customer.
    const managerSmsPayload = {
      from: telnyxFromNumber,
      to: notificationPhone,
      text: `New Contact Form for dealer ${dealerId}\nName: ${name || 'N/A'}\nEmail: ${email || 'N/A'}\nPhone: ${phone || 'N/A'}\nSubject: ${subject || 'N/A'}\nPreferred: ${preferredContact || 'N/A'}\nMessage: ${message || 'N/A'}`
    };
    const customerSmsPayload = {
      from: telnyxFromNumber,
      to: phone ? (String(phone).startsWith('+') ? phone : (String(phone).replace(/\D/g, '').startsWith('1') ? `+${String(phone).replace(/\D/g, '')}` : `+1${String(phone).replace(/\D/g, '')}`)) : '',
      text: `Thanks ${name || 'for contacting us'} — we received your message and the dealership team will be in touch shortly.`
    };

    // Email Payload with verified email_address_id
    const emailPayload = {
      from: {
        email_address_id: 32138,
        name: "Savvy Dealer System"
      },
      to: [
        {
          email: notificationEmail,
          name: "Savvy Dealer System"
        }
      ],
      subject: `New Contact Form - ${subject || 'General Inquiry'}`,
      body: `NEW CONTACT FORM SUBMISSION\n` +
            `================================\n\n` +
            `Name: ${name || 'N/A'}\n` +
            `Email: ${email || 'N/A'}\n` +
            `Phone: ${phone || 'N/A'}\n` +
            `Subject: ${subject || 'N/A'}\n` +
            `Preferred Contact: ${preferredContact || 'N/A'}\n\n` +
            `MESSAGE:\n` +
            `--------\n` +
            `${message || 'No message'}\n\n` +
            `================================\n` +
            `Submitted: ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })}`
    };

    console.log("Telnyx SMS payload prepared for dealership notification.");
    console.log("ClickSend Email Payload:", JSON.stringify(emailPayload, null, 2));

    // Send the dealership notification through Telnyx.
    const smsResponse = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${telnyxApiKey}`
      },
      body: JSON.stringify(managerSmsPayload)
    });
    const smsData = await smsResponse.json();

    // Send an acknowledgement to the customer when a phone number was supplied.
    const customerSmsResponse = customerSmsPayload.to ? await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${telnyxApiKey}`
      },
      body: JSON.stringify(customerSmsPayload)
    }) : null;
    const customerSmsData = customerSmsResponse ? await customerSmsResponse.json() : null;

    // Email is optional and remains separate from Telnyx SMS.
    const emailResponse = notificationEmail && authString ? await fetch("https://rest.clicksend.com/v3/email/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Basic ${authString}`
      },
      body: JSON.stringify(emailPayload)
    }) : null;
    const emailData = emailResponse ? await emailResponse.json() : null;

    const responseDetails = {
      sms: { status: smsResponse.status, body: smsData },
      customerSms: customerSmsResponse ? { status: customerSmsResponse.status, body: customerSmsData } : { status: "not-requested" },
      email: emailResponse ? { status: emailResponse.status, body: emailData } : { status: "not-configured" }
    };

    console.log("Notification response:", JSON.stringify(responseDetails, null, 2));

    const smsSuccess = smsResponse.ok && (!customerSmsResponse || customerSmsResponse.ok);
    const emailSuccess = !emailResponse || emailResponse.ok;

    if (!smsSuccess || !emailSuccess) {
      return res.status(500).json({
        error: "Failed to send notification",
        smsSuccess,
        emailSuccess,
        responseDetails
      });
    }

    return res.status(200).json({
      success: true,
      message: "Telnyx SMS notifications and email sent successfully",
      smsSuccess,
      emailSuccess,
      responseDetails
    });

  } catch (error) {
    console.error("Error:", error);
    return res.status(500).json({
      error: "Failed to send notification",
      details: error.message
    });
  }
}