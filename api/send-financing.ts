// api/send-financing.js
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const formData = req.body;

  const telnyxApiKey = process.env.TELNYX_API_KEY;
  const telnyxFromNumber = process.env.TELNYX_FROM_NUMBER;
  const clicksUsername = process.env.CLICKSEND_USERNAME;
  const clicksApiKey = process.env.CLICKSEND_API_KEY;
  const notificationPhone = process.env.NOTIFICATION_PHONE;
  const notificationEmail = process.env.NOTIFICATION_EMAIL;

  if (!formData.dealerId || !telnyxApiKey || !telnyxFromNumber || !notificationPhone) {
    return res.status(500).json({ error: "Missing environment variables" });
  }

  try {
    const authString = clicksUsername && clicksApiKey ? Buffer.from(`${clicksUsername}:${clicksApiKey}`).toString('base64') : null;
    const fullName = `${formData.firstName || ''}${formData.middleName ? ' ' + formData.middleName : ''} ${formData.lastName || ''}`.trim();

    // Telnyx SMS to the dealership, plus an acknowledgement to the applicant.
    const applicantPhone = String(formData.mobilePhone || "");
    const normalizedApplicantPhone = applicantPhone.startsWith("+") ? applicantPhone :
      (applicantPhone.replace(/\D/g, "").startsWith("1") ? `+${applicantPhone.replace(/\D/g, "")}` : `+1${applicantPhone.replace(/\D/g, "")}`);
    const smsPayload = {
      from: telnyxFromNumber,
      to: notificationPhone,
      text: `New Financing Application for dealer ${formData.dealerId}\nName: ${fullName || 'N/A'}\nEmail: ${formData.email || 'N/A'}\nPhone: ${formData.mobilePhone || 'N/A'}\nVehicle: ${formData.vehicleToFinance || 'N/A'}\nAmount Required: ${formData.amountRequired || 'N/A'}\nDownpayment: ${formData.downpayment || 'N/A'}\nAdditional Comments: ${formData.additionalComments || 'None'}`
    };
    const applicantSmsPayload = {
      from: telnyxFromNumber,
      to: normalizedApplicantPhone,
      text: `Thanks ${fullName || 'for applying'} — we received your financing application. The dealership team will contact you about next steps.`
    };

    // Email Payload with HTML formatting
    const emailHtml = `<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 800px; margin: 0 auto; padding: 20px; background-color: #f4f4f4; }
    .container { background-color: #ffffff; padding: 30px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    h1 { color: #2c3e50; border-bottom: 3px solid #3498db; padding-bottom: 10px; margin-bottom: 20px; }
    h2 { color: #34495e; background-color: #ecf0f1; padding: 10px 15px; margin-top: 25px; margin-bottom: 15px; border-left: 4px solid #3498db; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    td { padding: 10px; border-bottom: 1px solid #e0e0e0; }
    td:first-child { font-weight: bold; color: #555; width: 40%; }
    td:last-child { color: #333; }
    .highlight { background-color: #fff3cd; padding: 15px; border-radius: 5px; margin: 20px 0; border-left: 4px solid #ffc107; }
    .timestamp { text-align: right; color: #7f8c8d; font-size: 14px; margin-top: 30px; padding-top: 20px; border-top: 2px solid #ecf0f1; }
    .consent-yes { color: #27ae60; font-weight: bold; }
    .consent-no { color: #e74c3c; font-weight: bold; }
  </style>
</head>
<body>
  <div class="container">
    <h1>NEW CREDIT APPLICATION</h1>

    <h2>Applicant Information</h2>
    <table>
      <tr><td>First Name</td><td>${formData.firstName || 'N/A'}</td></tr>
      <tr><td>Middle Name</td><td>${formData.middleName || 'N/A'}</td></tr>
      <tr><td>Last Name</td><td>${formData.lastName || 'N/A'}</td></tr>
      <tr><td>Address 1</td><td>${formData.address1 || 'N/A'}</td></tr>
      <tr><td>Address 2</td><td>${formData.address2 || 'N/A'}</td></tr>
      <tr><td>City</td><td>${formData.city || 'N/A'}</td></tr>
      <tr><td>State</td><td>${formData.state || 'N/A'}</td></tr>
      <tr><td>Zip</td><td>${formData.zip || 'N/A'}</td></tr>
      <tr><td>Social Security</td><td>${formData.ssn || 'N/A'}</td></tr>
      <tr><td>Date of Birth</td><td>${formData.dob || 'N/A'}</td></tr>
      <tr><td>Driver's License Number</td><td>${formData.dlNumber || 'N/A'}</td></tr>
      <tr><td>Driver's License State</td><td>${formData.dlState || 'N/A'}</td></tr>
      <tr><td>Driver's License Expiration</td><td>${formData.dlExp || 'N/A'}</td></tr>
      <tr><td>Mobile Phone</td><td>${formData.mobilePhone || 'N/A'}</td></tr>
      <tr><td>Home Phone</td><td>${formData.homePhone || 'N/A'}</td></tr>
      <tr><td>Email</td><td>${formData.email || 'N/A'}</td></tr>
      <tr><td>Time at Residence</td><td>${formData.residenceYears || '0'} Years, ${formData.residenceMonths || '0'} Months</td></tr>
      <tr><td>Residence Type</td><td>${formData.residenceType || 'N/A'}</td></tr>
      <tr><td>Rent/Mortgage</td><td>${formData.rentMortgage || 'N/A'}</td></tr>
    </table>

    <h2>Employment Information</h2>
    <table>
      <tr><td>Employer</td><td>${formData.employer || 'N/A'}</td></tr>
      <tr><td>Employer Type</td><td>${formData.employerType || 'N/A'}</td></tr>
      <tr><td>Monthly Income</td><td>${formData.monthlyIncome || 'N/A'}</td></tr>
      <tr><td>Occupation</td><td>${formData.occupation || 'N/A'}</td></tr>
      <tr><td>Employer Address 1</td><td>${formData.employerAddress1 || 'N/A'}</td></tr>
      <tr><td>Employer Address 2</td><td>${formData.employerAddress2 || 'N/A'}</td></tr>
      <tr><td>Employer City</td><td>${formData.employerCity || 'N/A'}</td></tr>
      <tr><td>Employer State</td><td>${formData.employerState || 'N/A'}</td></tr>
      <tr><td>Employer Zip</td><td>${formData.employerZip || 'N/A'}</td></tr>
      <tr><td>Work Phone</td><td>${formData.workPhone || 'N/A'}</td></tr>
      <tr><td>Time on Job</td><td>${formData.jobYears || '0'} Years, ${formData.jobMonths || '0'} Months</td></tr>
    </table>

    <h2>Co-Buyer</h2>
    <table>
      <tr><td>Has Co-Buyer</td><td><strong>${formData.hasCoBuyer ? 'Yes' : 'No'}</strong></td></tr>
    </table>

    <h2>Vehicle Information</h2>
    <table>
      <tr><td>Vehicle To Finance</td><td><strong>${formData.vehicleToFinance || 'N/A'}</strong></td></tr>
      <tr><td>Stock Number</td><td>${formData.stockNumber || 'N/A'}</td></tr>
      <tr><td>Year</td><td>${formData.year || 'N/A'}</td></tr>
      <tr><td>Make</td><td>${formData.make || 'N/A'}</td></tr>
      <tr><td>Model</td><td>${formData.model || 'N/A'}</td></tr>
      <tr><td>Trim</td><td>${formData.trim || 'N/A'}</td></tr>
      <tr><td>VIN</td><td>${formData.vin || 'N/A'}</td></tr>
      <tr><td>Mileage</td><td>${formData.mileage || 'N/A'}</td></tr>
    </table>

    <h2>Bank Information - Checking Account</h2>
    <table>
      <tr><td>Checking Account</td><td>${formData.checkingAccount || 'N/A'}</td></tr>
      <tr><td>Account Number</td><td>${formData.checkingAccountNumber || 'N/A'}</td></tr>
      <tr><td>Bank Name</td><td>${formData.checkingBankName || 'N/A'}</td></tr>
      <tr><td>Address 1</td><td>${formData.checkingBankAddress1 || 'N/A'}</td></tr>
      <tr><td>Address 2</td><td>${formData.checkingBankAddress2 || 'N/A'}</td></tr>
      <tr><td>City</td><td>${formData.checkingBankCity || 'N/A'}</td></tr>
      <tr><td>State</td><td>${formData.checkingBankState || 'N/A'}</td></tr>
      <tr><td>Zip</td><td>${formData.checkingBankZip || 'N/A'}</td></tr>
      <tr><td>Phone</td><td>${formData.checkingBankPhone || 'N/A'}</td></tr>
    </table>

    <h2>Bank Information - Savings Account</h2>
    <table>
      <tr><td>Savings Account</td><td>${formData.savingsAccount || 'N/A'}</td></tr>
      <tr><td>Account Number</td><td>${formData.savingsAccountNumber || 'N/A'}</td></tr>
      <tr><td>Bank Name</td><td>${formData.savingsBankName || 'N/A'}</td></tr>
      <tr><td>Address 1</td><td>${formData.savingsBankAddress1 || 'N/A'}</td></tr>
      <tr><td>Address 2</td><td>${formData.savingsBankAddress2 || 'N/A'}</td></tr>
      <tr><td>City</td><td>${formData.savingsBankCity || 'N/A'}</td></tr>
      <tr><td>State</td><td>${formData.savingsBankState || 'N/A'}</td></tr>
      <tr><td>Zip</td><td>${formData.savingsBankZip || 'N/A'}</td></tr>
      <tr><td>Phone</td><td>${formData.savingsBankPhone || 'N/A'}</td></tr>
    </table>

    <h2>Financing Information</h2>
    <table>
      <tr><td>Loan Term (Months)</td><td><strong>${formData.loanTerm || 'N/A'}</strong></td></tr>
      <tr><td>Amount Required</td><td><strong>${formData.amountRequired || 'N/A'}</strong></td></tr>
      <tr><td>Downpayment</td><td><strong>${formData.downpayment || 'N/A'}</strong></td></tr>
    </table>

    ${formData.additionalComments ? `
    <div class="highlight">
      <h2 style="margin-top: 0; background: none; padding: 0; border: none;">Additional Comments</h2>
      <p style="margin: 10px 0 0 0;">${formData.additionalComments}</p>
    </div>
    ` : ''}

    <h2>Consent</h2>
    <table>
      <tr><td>Credit Check Consent</td><td class="${formData.consentAcknowledged ? 'consent-yes' : 'consent-no'}">${formData.consentAcknowledged ? 'Yes' : 'No'}</td></tr>
      <tr><td>Text/Phone Consent</td><td class="${formData.textConsentAcknowledged ? 'consent-yes' : 'consent-no'}">${formData.textConsentAcknowledged ? 'Yes' : 'No'}</td></tr>
    </table>

    <div class="timestamp">
      <strong>Submitted:</strong> ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })}
    </div>
  </div>
</body>
</html>`;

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
      subject: `New Financing Application - ${fullName}`,
      body: emailHtml
    };

    console.log("Telnyx financing SMS payload prepared.");
    console.log("ClickSend Email Payload:", JSON.stringify(emailPayload, null, 2));

    // Send the dealership notification through Telnyx.
    const smsResponse = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${telnyxApiKey}`
      },
      body: JSON.stringify(smsPayload)
    });
    const smsData = await smsResponse.json();

    // Send an acknowledgement to the applicant.
    const applicantSmsResponse = normalizedApplicantPhone.length >= 11 ? await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${telnyxApiKey}`
      },
      body: JSON.stringify(applicantSmsPayload)
    }) : null;
    const applicantSmsData = applicantSmsResponse ? await applicantSmsResponse.json() : null;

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
      applicantSms: applicantSmsResponse ? { status: applicantSmsResponse.status, body: applicantSmsData } : { status: "not-sent" },
      email: emailResponse ? { status: emailResponse.status, body: emailData } : { status: "not-configured" }
    };

    console.log("Notification response:", JSON.stringify(responseDetails, null, 2));

    const smsSuccess = smsResponse.ok && (!applicantSmsResponse || applicantSmsResponse.ok);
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