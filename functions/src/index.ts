import { onRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import axios from 'axios';

if (admin.apps.length === 0) admin.initializeApp();


interface TelnyxResponse {
    data?: { id?: string; to?: string; from?: string; status?: string };
    errors?: Array<{ code?: string; detail?: string }>;
}

interface ManagerAlertRequest {
    dealerId: string;
    soldVehicleId: string;
    feedbackToken: string;
    customerName: string;
    customerPhone: string;
    vehicle: string;
    feedback: string;
}

interface SendReviewRequest {
    dealerId: string;
    customerName: string;
    customerPhone: string;
    vehicleYear: number;
    vehicleMake: string;
    vehicleModel: string;
    soldVehicleId: string;
}

const APP_BASE_URL = (process.env.APP_BASE_URL || 'https://savvy-dealer-system.netlify.app').replace(/\/$/, '');
const TELNYX_URL = 'https://api.telnyx.com/v2/messages';
const DEALERSHIP_NAME = 'Savvy Dealer System';
const FEEDBACK_BASE_URL = `${APP_BASE_URL}/feedback`;

const TELNYX_API_KEY = process.env.TELNYX_API_KEY || '';
const TELNYX_FROM_NUMBER = process.env.TELNYX_FROM_NUMBER || '';
const TELNYX_MANAGER_PHONE = process.env.MANAGER_PHONE || '';

// ================ SEND REVIEW LINK (CALLED IMMEDIATELY) ================
export const sendReviewLink = onRequest({ cors: true }, async (req, res) => {
    try {
        if (req.method !== 'POST') {
            res.status(405).json({ success: false, message: 'Method not allowed' });
            return;
        }

        const body = req.body as SendReviewRequest;
        const { dealerId, customerName, customerPhone, vehicleYear, vehicleMake, vehicleModel, soldVehicleId } = body;

        if (!dealerId || !customerName || !customerPhone || !vehicleYear || !vehicleMake || !vehicleModel || !soldVehicleId) {
            res.status(400).json({ success: false, message: 'Missing required fields' });
            return;
        }

        const authHeader = String(req.headers.authorization || '');
        const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
        if (!idToken) { res.status(401).json({ success: false, message: 'Authentication required' }); return; }
        const authenticatedUser = await admin.auth().verifyIdToken(idToken);
        const membership = await admin.firestore().doc(`dealers/${dealerId}/members/${authenticatedUser.uid}`).get();
        if (!membership.exists || membership.data()?.active !== true || !['owner', 'admin', 'sales'].includes(String(membership.data()?.role))) {
            res.status(403).json({ success: false, message: 'No permission to send dealership review messages' });
            return;
        }

        if (!TELNYX_API_KEY) {
            console.error('Missing Telnyx API key');
            res.status(500).json({ success: false, message: 'SMS service not configured' });
            return;
        }

        // Validate phone number
        const cleanNumber = customerPhone.replace(/\D/g, '');
        if (cleanNumber.length < 10) {
            res.status(400).json({ success: false, message: 'Invalid phone number' });
            return;
        }

        // Generate unique feedback token
        const feedbackToken = `${soldVehicleId}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

        const dealerSnapshot = await admin.firestore().doc(`dealers/${dealerId}`).get();
        if (!dealerSnapshot.exists || dealerSnapshot.data()?.status !== 'active') {
            res.status(404).json({ success: false, message: 'Dealership not found or inactive' });
            return;
        }
        const dealerData = dealerSnapshot.data() || {};
        const dealerName = String(dealerData.name || DEALERSHIP_NAME);
        const feedbackPageUrl = dealerData.websiteUrl ? `${String(dealerData.websiteUrl).replace(/\/$/, '')}/feedback` : FEEDBACK_BASE_URL;
        const feedbackLink = `${feedbackPageUrl}?dealerId=${encodeURIComponent(dealerId)}&token=${feedbackToken}`;
        const senderNumber = String(dealerData.telnyxFromNumber || TELNYX_FROM_NUMBER);
        if (!senderNumber) {
            res.status(500).json({ success: false, message: 'Telnyx sending number is not configured for this dealership' });
            return;
        }
        const message = `Hi ${customerName}, thank you for your recent purchase of the ${vehicleYear} ${vehicleMake} ${vehicleModel} from ${dealerName}. We value your feedback: ${feedbackLink}`;

        console.log(`Sending review link to ${customerPhone}`);
        const smsSent = await sendTelnyxSMS(customerPhone, message, senderNumber);

        if (smsSent) {
            // Update sold vehicle record
            await admin.firestore().doc(`dealers/${dealerId}/sold_vehicles/${soldVehicleId}`).update({
                feedbackToken: feedbackToken,
                feedbackLink: feedbackLink,
                feedbackSent: true,
                feedbackSentAt: admin.firestore.FieldValue.serverTimestamp(),
                smsStatus: 'sent'
            });

            console.log(`✓ Review link sent successfully to ${customerPhone}`);
            res.status(200).json({ 
                success: true, 
                message: 'Review link sent successfully',
                feedbackLink: feedbackLink
            });
        } else {
            // Update with failure status
            await admin.firestore().doc(`dealers/${dealerId}/sold_vehicles/${soldVehicleId}`).update({
                smsStatus: 'failed',
                lastAttempt: admin.firestore.FieldValue.serverTimestamp()
            });

            console.error(`✗ Failed to send review link to ${customerPhone}`);
            res.status(500).json({ success: false, message: 'Failed to send SMS' });
        }

    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error('Error sending review link:', errorMessage);
        res.status(500).json({ success: false, message: 'Error sending review link', error: errorMessage });
    }
});

// ================ FACEBOOK FEED ================
export const facebookFeed = onRequest(async (_req, res) => {
    res.status(410).json({
        success: false,
        message: "The shared inventory feed has been retired. Create a dealer-specific Meta inventory feed from the dealership dashboard."
    });
});

// ================ TEST FEEDBACK FUNCTION ================
export const testFeedback = onRequest({ cors: true }, async (req, res) => {
    try {
        if (req.method !== "POST") {
            res.status(405).json({ success: false, message: "Method not allowed" });
            return;
        }
        const authHeader = String(req.headers.authorization || "");
        const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!idToken) { res.status(401).json({ success: false, message: "Authentication required" }); return; }
        const authenticatedUser = await admin.auth().verifyIdToken(idToken);
        const dealerId = String(req.body?.dealerId || "").trim();
        if (!dealerId) { res.status(400).json({ success: false, message: "Dealership is required" }); return; }
        const dealerRef = admin.firestore().doc(`dealers/${dealerId}`);
        const [dealerSnapshot, membership] = await Promise.all([
            dealerRef.get(),
            dealerRef.collection("members").doc(authenticatedUser.uid).get()
        ]);
        const dealerData = dealerSnapshot.data() || {};
        if (!dealerSnapshot.exists || dealerData.status !== "active") {
            res.status(404).json({ success: false, message: "Dealership not found or inactive" });
            return;
        }
        if (!membership.exists || membership.data()?.active !== true ||
            !["owner", "admin"].includes(String(membership.data()?.role))) {
            res.status(403).json({ success: false, message: "Only dealership owners and admins can send test messages" });
            return;
        }
        const testPhone = String(dealerData.managerPhone || process.env.TEST_PHONE || "");
        const senderNumber = String(dealerData.telnyxFromNumber || TELNYX_FROM_NUMBER);
        if (!TELNYX_API_KEY || !senderNumber || !testPhone) {
            res.status(503).json({ success: false, message: "Telnyx test destination or sender is not configured" });
            return;
        }
        const feedbackLink = `${FEEDBACK_BASE_URL}?dealerId=${encodeURIComponent(dealerId)}&token=test`;
        const message = `TEST from ${String(dealerData.name || DEALERSHIP_NAME)}: Your dealership SMS notifications are connected. ${feedbackLink}`;
        const smsSent = await sendTelnyxSMS(testPhone, message, senderNumber);
        if (!smsSent) {
            res.status(502).json({ success: false, message: "Telnyx did not accept the test message" });
            return;
        }
        res.status(200).json({ success: true, message: `Test SMS sent to the dealership manager number ending ${testPhone.slice(-4)}` });
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        console.error("Test feedback error:", errorMessage);
        res.status(500).json({ success: false, message: "Test failed" });
    }
});

// ================ SEND MANAGER ALERT ================
export const sendManagerAlert = onRequest({ cors: true }, async (req, res) => {
    try {
        if (req.method !== 'POST') {
            res.status(405).send('Method not allowed');
            return;
        }

        const requestBody = req.body as ManagerAlertRequest;
        const { dealerId, soldVehicleId, feedbackToken, customerName, customerPhone, vehicle, feedback } = requestBody;

        if (!dealerId || !soldVehicleId || !feedbackToken || !TELNYX_API_KEY) {
            res.status(400).send('Dealer, sale, feedback token, and Telnyx configuration are required');
            return;
        }

        const saleSnapshot = await admin.firestore().doc(`dealers/${dealerId}/sold_vehicles/${soldVehicleId}`).get();
        const saleData = saleSnapshot.data();
        if (!saleSnapshot.exists || saleData?.feedbackToken !== feedbackToken || saleData?.feedbackSubmitted !== true) {
            res.status(403).json({ success: false, message: 'Feedback token is invalid or has not been submitted' });
            return;
        }
        const dealerSnapshot = await admin.firestore().doc(`dealers/${dealerId}`).get();
        if (!dealerSnapshot.exists || dealerSnapshot.data()?.status !== 'active') {
            res.status(404).json({ success: false, message: 'Dealership not found or inactive' });
            return;
        }
        const dealerData = dealerSnapshot.data() || {};
        const managerPhone = String(dealerData.managerPhone || TELNYX_MANAGER_PHONE);
        const senderNumber = String(dealerData.telnyxFromNumber || TELNYX_FROM_NUMBER);
        if (!senderNumber) {
            res.status(500).json({ success: false, message: 'Telnyx sending number is not configured for this dealership' });
            return;
        }
        const managerMessage = `NEGATIVE FEEDBACK ALERT: ${customerName} (${customerPhone}) for ${vehicle}. Feedback: "${feedback.substring(0, 150)}..."`;

        console.log(`Sending manager alert: ${managerMessage}`);
        const smsSent = await sendTelnyxSMS(managerPhone, managerMessage, senderNumber);

        if (smsSent) {
            const alertsRef = admin.firestore().collection(`dealers/${dealerId}/manager_alerts`);
            await alertsRef.add({
                type: 'negative_feedback',
                customerName,
                customerPhone,
                vehicle,
                feedback,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                status: 'unread',
                priority: 'high',
                smsSent: true
            });

            res.status(200).json({ success: true, message: 'Manager alerted via SMS' });
        } else {
            res.status(500).json({ success: false, message: 'Failed to send manager alert' });
        }

    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error('Manager alert error:', errorMessage);
        res.status(500).json({ success: false, message: 'Error sending manager alert', error: errorMessage });
    }
});

// ================ HELPER FUNCTIONS ================
async function sendTelnyxSMS(toNumber: string, message: string, fromNumber = TELNYX_FROM_NUMBER): Promise<boolean> {
    try {
        if (!TELNYX_API_KEY || !fromNumber) {
            console.error('Missing Telnyx API key or sending number');
            return false;
        }

        const digits = toNumber.replace(/\D/g, '');
        if (digits.length < 10 || digits.length > 15) {
            console.error(`Invalid phone number: ${toNumber}`);
            return false;
        }
        const formattedTo = toNumber.startsWith('+') ? toNumber : (digits.startsWith('1') ? `+${digits}` : `+1${digits}`);
        const formattedFrom = fromNumber.startsWith('+') ? fromNumber : `+${fromNumber.replace(/\D/g, '')}`;

        const response = await axios.post<TelnyxResponse>(
            TELNYX_URL,
            { from: formattedFrom, to: formattedTo, text: message },
            {
                headers: {
                    Authorization: `Bearer ${TELNYX_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                timeout: 15000
            }
        );

        const messageId = response.data?.data?.id;
        if (!messageId) {
            console.error('Telnyx response did not include a message ID', response.data?.errors);
            return false;
        }
        console.log(`Telnyx accepted message ${messageId} for ${formattedTo}`);
        return true;
    } catch (error: unknown) {
        if (axios.isAxiosError(error)) {
            console.error('Telnyx API Error:', {
                status: error.response?.status,
                data: JSON.stringify(error.response?.data),
                message: error.message
            });
        } else {
            console.error('Telnyx Error:', error instanceof Error ? error.message : 'Unknown error');
        }
        return false;
    }
}

export { createDealer, inviteDealerMember, acceptDealerInvite, listMyDealers, decodeVehicleVin, saveInventoryVehicle, createMetaInventoryFeed, metaInventoryFeed, createR2VehicleUpload, getPublicInventory, getPublicVehicle } from "./dealers";
