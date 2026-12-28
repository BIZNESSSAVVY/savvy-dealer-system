export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const formData = req.body || {};
  const telnyxApiKey = process.env.TELNYX_API_KEY;
  const telnyxFromNumber = process.env.TELNYX_FROM_NUMBER;
  const notificationPhone = process.env.NOTIFICATION_PHONE;
  const notificationEmail = process.env.NOTIFICATION_EMAIL;
  const resendApiKey = process.env.RESEND_API_KEY;
  const resendFromEmail = process.env.RESEND_FROM_EMAIL;

  if (!formData.dealerId || !telnyxApiKey || !telnyxFromNumber || !notificationPhone) {
    return res.status(500).json({ error: "Missing Telnyx or dealership notification configuration" });
  }
  if (notificationEmail && (!resendApiKey || !resendFromEmail)) {
    return res.status(500).json({ error: "Email notification is enabled but Resend is not configured" });
  }

  try {
    const fullName = `${formData.firstName || ""}${formData.middleName ? " " + formData.middleName : ""} ${formData.lastName || ""}`.trim();
    const applicantPhone = String(formData.mobilePhone || "");
    const digits = applicantPhone.replace(/\D/g, "");
    const normalizedApplicantPhone = applicantPhone.startsWith("+") ? applicantPhone :
      (digits.startsWith("1") ? `+${digits}` : (digits ? `+1${digits}` : ""));
    const smsPayload = {
      from: telnyxFromNumber,
      to: notificationPhone,
      text: `New financing application for dealer ${formData.dealerId}\nName: ${fullName || "N/A"}\nEmail: ${formData.email || "N/A"}\nPhone: ${formData.mobilePhone || "N/A"}\nVehicle: ${formData.vehicleToFinance || "N/A"}\nAmount required: ${formData.amountRequired || "N/A"}\nDownpayment: ${formData.downpayment || "N/A"}`
    };
    const applicantSmsPayload = {
      from: telnyxFromNumber,
      to: normalizedApplicantPhone,
      text: `Thanks ${fullName || "for applying"} — we received your financing application. The dealership team will contact you about next steps.`
    };

    const smsResponse = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${telnyxApiKey}` },
      body: JSON.stringify(smsPayload)
    });
    const smsData = await smsResponse.json();

    const applicantSmsResponse = digits.length >= 10 ? await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${telnyxApiKey}` },
      body: JSON.stringify(applicantSmsPayload)
    }) : null;
    const applicantSmsData = applicantSmsResponse ? await applicantSmsResponse.json() : null;

    // Financing applications contain highly sensitive identity and financial data.
    // Email carries an alert only; the dealership must review the application in its authenticated system.
    const emailResponse = notificationEmail ? await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${resendApiKey}` },
      body: JSON.stringify({
        from: resendFromEmail,
        to: [notificationEmail],
        subject: `New Financing Application - ${fullName || "Applicant"}`,
        text: `A financing application was submitted for dealership ${formData.dealerId}.\nApplicant: ${fullName || "Not provided"}\nVehicle: ${formData.vehicleToFinance || "Not specified"}\n\nFor privacy and security, this email does not contain Social Security numbers, dates of birth, driver's license details, bank account information, or the full application. Sign in to the authenticated dealership system to review the application.`,
        html: `<h2>New financing application</h2><p>A financing application was submitted for dealership <strong>${String(formData.dealerId).replace(/[&<>"']/g, "")}</strong>.</p><p><strong>Applicant:</strong> ${String(fullName || "Not provided").replace(/[&<>"']/g, "")}</p><p><strong>Vehicle:</strong> ${String(formData.vehicleToFinance || "Not specified").replace(/[&<>"']/g, "")}</p><p>For privacy and security, this email does not contain Social Security numbers, dates of birth, driver's license details, bank account information, or the full application. Sign in to the authenticated dealership system to review the application.</p>`
      })
    }) : null;
    const emailData = emailResponse ? await emailResponse.json() : null;

    const smsSuccess = smsResponse.ok && (!applicantSmsResponse || applicantSmsResponse.ok);
    const emailSuccess = !emailResponse || emailResponse.ok;
    const responseDetails = {
      sms: { status: smsResponse.status, body: smsData },
      applicantSms: applicantSmsResponse ? { status: applicantSmsResponse.status, body: applicantSmsData } : { status: "not-sent" },
      email: emailResponse ? { status: emailResponse.status, body: emailData } : { status: "not-configured" }
    };

    if (!smsSuccess || !emailSuccess) {
      console.error("Financing notification failure", JSON.stringify(responseDetails));
      return res.status(500).json({ error: "Failed to send notification", smsSuccess, emailSuccess });
    }

    return res.status(200).json({ success: true, message: "Telnyx SMS and Resend email notifications processed", smsSuccess, emailSuccess });
  } catch (error) {
    console.error("Financing notification error:", error);
    return res.status(500).json({ error: "Failed to send notification" });
  }
}
