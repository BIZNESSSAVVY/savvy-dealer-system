import { onRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import axios from 'axios';
import { randomBytes } from 'node:crypto';
import { enforceRateLimit } from './dealers';

if (admin.apps.length === 0) admin.initializeApp();


interface TelnyxResponse {
    data?: { id?: string; to?: string; from?: string; status?: string };
    errors?: Array<{ code?: string; detail?: string }>;
}

interface SendReviewRequest {
    dealerId: string;
    soldVehicleId: string;
}

const APP_BASE_URL = (process.env.APP_BASE_URL || 'https://savvy-dealer-platform.netlify.app').replace(/\/$/, '');
const TELNYX_URL = 'https://api.telnyx.com/v2/messages';
const DEALERSHIP_NAME = 'Savvy Dealer System';
const FEEDBACK_BASE_URL = `${APP_BASE_URL}/feedback`;

const TELNYX_API_KEY = process.env.TELNYX_API_KEY || '';
const TELNYX_FROM_NUMBER = process.env.TELNYX_FROM_NUMBER || '';

// ================ SEND REVIEW LINK (CALLED IMMEDIATELY) ================
export const sendReviewLink = onRequest({ cors: true }, async (req, res) => {
    try {
        if (req.method !== 'POST') {
            res.status(405).json({ success: false, message: 'Method not allowed' });
            return;
        }

        const body = req.body as SendReviewRequest;
        const dealerId = String(body?.dealerId || '').trim();
        const soldVehicleId = String(body?.soldVehicleId || '').trim();

        if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) || !/^[A-Za-z0-9_-]{1,128}$/.test(soldVehicleId)) {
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
        await enforceRateLimit(dealerId, { ip: req.ip }, 'review-sms', 8);

        if (!TELNYX_API_KEY) {
            console.error('Missing Telnyx API key');
            res.status(500).json({ success: false, message: 'SMS service not configured' });
            return;
        }

        const saleRef = admin.firestore().doc(`dealers/${dealerId}/sold_vehicles/${soldVehicleId}`);
        const saleSnapshot = await saleRef.get();
        const sale = saleSnapshot.data();
        if (!saleSnapshot.exists || sale?.requestFeedback !== true) {
            res.status(404).json({ success: false, message: 'Feedback was not requested for this sale.' });
            return;
        }
        const customerName = String(sale.customerName || '').trim().slice(0, 120);
        const customerPhone = String(sale.customerPhone || '').trim().slice(0, 40);
        const vehicleYear = Number(sale.year);
        const vehicleMake = String(sale.make || '').trim().slice(0, 40);
        const vehicleModel = String(sale.model || '').trim().slice(0, 60);
        const cleanNumber = customerPhone.replace(/\D/g, '');
        if (!customerName || !customerPhone || cleanNumber.length < 10 || cleanNumber.length > 15 ||
            !Number.isInteger(vehicleYear) || !vehicleMake || !vehicleModel) {
            res.status(400).json({ success: false, message: 'The sale record is missing valid customer or vehicle details.' });
            return;
        }

        const feedbackToken = randomBytes(32).toString('base64url');

        const dealerSnapshot = await admin.firestore().doc(`dealers/${dealerId}`).get();
        if (!dealerSnapshot.exists || dealerSnapshot.data()?.status !== 'active') {
            res.status(404).json({ success: false, message: 'Dealership not found or inactive' });
            return;
        }
        const dealerData = dealerSnapshot.data() || {};
        const dealerName = String(dealerData.name || DEALERSHIP_NAME);
        const feedbackPageUrl = FEEDBACK_BASE_URL;
        const feedbackLink = `${feedbackPageUrl}?dealerId=${encodeURIComponent(dealerId)}&token=${feedbackToken}`;
        const senderNumber = String(dealerData.telnyxFromNumber || TELNYX_FROM_NUMBER);
        if (!senderNumber) {
            res.status(500).json({ success: false, message: 'Telnyx sending number is not configured for this dealership' });
            return;
        }
        await admin.firestore().runTransaction(async (transaction) => {
            const currentSale = await transaction.get(saleRef);
            if (!currentSale.exists || currentSale.data()?.requestFeedback !== true ||
                currentSale.data()?.feedbackSubmitted === true) {
                throw new Error('FEEDBACK_NOT_REQUESTED');
            }
            transaction.update(saleRef, {
                feedbackToken,
                feedbackTokenVersion: 2,
                feedbackExpiresAt: admin.firestore.Timestamp.fromDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)),
                feedbackSent: false,
                smsStatus: 'pending'
            });
        });
        const message = `Hi ${customerName}, thank you for your recent purchase of the ${vehicleYear} ${vehicleMake} ${vehicleModel} from ${dealerName}. We value your feedback: ${feedbackLink}`;

        console.log(`Sending review link for sale ${soldVehicleId}`);
        const smsSent = await sendTelnyxSMS(customerPhone, message, senderNumber);

        if (smsSent) {
            // Update sold vehicle record
            await saleRef.update({
                feedbackToken: feedbackToken,
                feedbackTokenVersion: 2,
                feedbackLink: feedbackLink,
                feedbackSent: true,
                feedbackExpiresAt: admin.firestore.Timestamp.fromDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)),
                feedbackSentAt: admin.firestore.FieldValue.serverTimestamp(),
                smsStatus: 'sent'
            });

            console.log(`Review link sent for sale ${soldVehicleId}`);
            res.status(200).json({ 
                success: true, 
                message: 'Review link sent successfully',
                feedbackLink: feedbackLink
            });
        } else {
            // Update with failure status
            await saleRef.update({
                smsStatus: 'failed',
                lastAttempt: admin.firestore.FieldValue.serverTimestamp()
            });

            console.error(`Failed to send review link for sale ${soldVehicleId}`);
            res.status(500).json({ success: false, message: 'Failed to send SMS' });
        }

    } catch (error: unknown) {
        const errorCode = typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
        if (errorCode === 'resource-exhausted') {
            res.status(429).json({ success: false, message: 'Too many review messages. Please try again later.' });
            return;
        }
        console.error('Error sending review link:', error instanceof Error ? error.message : 'Unknown error');
        if (error instanceof Error && error.message === 'FEEDBACK_NOT_REQUESTED') {
            res.status(400).json({ success: false, message: 'Feedback was not requested for this sale.' });
            return;
        }
        res.status(500).json({ success: false, message: 'Unable to send the review link.' });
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
        const message = `TEST from ${String(dealerData.name || DEALERSHIP_NAME)}: Your dealership SMS notifications are connected.`;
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
export const sendManagerAlert = onRequest({ cors: true }, async (_req, res) => {
    res.status(410).json({
        success: false,
        message: "Customer feedback alerts are now created atomically by submitCustomerFeedback."
    });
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
            console.error('Invalid Telnyx destination number.');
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
        console.log(`Telnyx accepted message ${messageId}`);
        return true;
    } catch (error: unknown) {
        if (axios.isAxiosError(error)) {
            console.error('Telnyx API Error:', {
                status: error.response?.status,
                message: error.message
            });
        } else {
            console.error('Telnyx Error:', error instanceof Error ? error.message : 'Unknown error');
        }
        return false;
    }
}

export {
    createDealer, registerDealership, connectDealerWebsite, inviteDealerMember, acceptDealerInvite, listMyDealers, decodeVehicleVin,
    saveInventoryVehicle, deleteInventoryVehicle, completeVehicleSale, submitCreditApplication,
    createMetaInventoryFeed, metaInventoryFeed, createR2VehicleUpload, getPublicInventory,
    getPublicVehicle, resolvePublicDealer, getFeedbackDetails, submitCustomerFeedback,
    submitContactRequest, sendContactNotifications, sendFinancingNotifications, deleteR2VehicleImage
} from "./dealers";
