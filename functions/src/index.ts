import { onRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import axios from 'axios';

if (admin.apps.length === 0) admin.initializeApp();

interface Vehicle {
    id: string;
    make: string;
    model: string;
    year: number;
    price: number;
    mileage: number;
    vin: string;
    description: string;
    images: string[];
    stockNumber?: string;
    exteriorColor?: string;
    interiorColor?: string;
    transmission?: string;
    fuelType?: string;
    isNew?: boolean;
    bodyStyle?: string;
}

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
const WEBSITE_URL = APP_BASE_URL;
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
export const facebookFeed = onRequest(async (req, res) => {
    try {
        const snapshot = await admin.firestore().collection('vehicles').get();
        const vehicles: Vehicle[] = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        } as Vehicle));

        const xml = generateFacebookFeed(vehicles);

        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600');
        res.status(200).send(xml);

    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error('Feed error:', errorMessage);
        res.status(500).send('Error generating feed');
    }
});

// ================ TEST FEEDBACK FUNCTION ================
export const testFeedback = onRequest({ cors: true }, async (req, res) => {
    try {
        console.log('Test feedback function triggered');

        if (!TELNYX_API_KEY || !TELNYX_FROM_NUMBER) {
            res.status(500).json({ success: false, message: 'Telnyx credentials not configured' });
            return;
        }

        const testPhone = process.env.TEST_PHONE || TELNYX_MANAGER_PHONE;
        const feedbackToken = `test_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const feedbackLink = `${FEEDBACK_BASE_URL}?token=${feedbackToken}`;

        const message = `TEST from ${DEALERSHIP_NAME}: Hi Test Customer, thanks for your 2024 Test Make Test Model! Share your experience: ${feedbackLink}`;

        console.log(`Sending test SMS to ${testPhone}`);
        const smsSent = await sendTelnyxSMS(testPhone, message);

        if (smsSent) {
            res.status(200).json({
                success: true,
                message: `Test SMS sent to ${testPhone}`,
                content: message,
                link: feedbackLink
            });
        } else {
            res.status(500).json({
                success: false,
                message: 'Failed to send test SMS'
            });
        }

    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error('Test error:', errorMessage);
        res.status(500).json({
            success: false,
            message: 'Test failed',
            error: errorMessage
        });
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

// ================ FACEBOOK FEED HELPER FUNCTIONS ================
function generateFacebookFeed(vehicles: Vehicle[]): string {
    const listings = vehicles.map(v => {
        const mainImage = v.images?.[0] || '';
        const additionalImages = (v.images || []).slice(1, 10)
            .map(img => `        <image>
            <url>${escapeXml(img)}</url>
            <tag>Additional</tag>
        </image>`)
            .join('\n');

        const condition = v.isNew ? 'NEW' : 'USED';
        const bodyStyle = mapBodyStyle(v.bodyStyle);
        const description = v.description?.trim() || `${condition === 'NEW' ? 'Brand new' : 'Excellent condition'} ${v.year} ${v.make} ${v.model}. Contact Savvy Dealer System Sales for details.`;
        const vehicleId = v.stockNumber || v.id;

        return `    <listing>
        <vehicle_id>${escapeXml(vehicleId)}</vehicle_id>
        <vin>${escapeXml(v.vin || '')}</vin>
        <availability>AVAILABLE</availability>
        <make>${escapeXml(v.make)}</make>
        <model>${escapeXml(v.model)}</model>
        <year>${v.year}</year>
        <mileage>
            <value>${v.mileage}</value>
            <unit>MI</unit>
        </mileage>
        <price>${v.price} USD</price>
        <state_of_vehicle>${condition}</state_of_vehicle>
        <body_style>${bodyStyle}</body_style>
        <title>${escapeXml(`${v.year} ${v.make} ${v.model}`)}</title>
        <description>${escapeXml(description)}</description>
        <url>${escapeXml(`${WEBSITE_URL}/inventory/${v.id}`)}</url>
        <image>
            <url>${escapeXml(mainImage)}</url>
            <tag>Main</tag>
        </image>
${additionalImages}
        <exterior_color>${escapeXml(v.exteriorColor || 'Not Specified')}</exterior_color>
        <interior_color>${escapeXml(v.interiorColor || 'Not Specified')}</interior_color>
        <transmission>${escapeXml(v.transmission || 'Automatic')}</transmission>
        <fuel_type>${mapFuel(v.fuelType)}</fuel_type>
        <drivetrain>${mapDrivetrain(v.transmission)}</drivetrain>
        <address format="simple">
            <component name="addr1">102 USA BLVD</component>
            <component name="city">USA</component>
            <component name="region">US</component>
            <component name="postal_code">12345</component>
            <component name="country">US</component>
        </address>
        <dealer_name>Savvy Dealer System Sales</dealer_name>
        <dealer_phone>(302) 409-4992</dealer_phone>
    </listing>`;
    }).join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<listings>
    <title>Savvy Dealer System Sales - Vehicle Inventory</title>
    <link rel="self" href="${WEBSITE_URL}"/>
${listings}
</listings>`;
}

function escapeXml(str: string): string {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function mapFuel(fuel?: string): string {
    if (!fuel) return 'GASOLINE';
    const f = fuel.toLowerCase();
    if (f.includes('electric')) return 'ELECTRIC';
    if (f.includes('diesel')) return 'DIESEL';
    if (f.includes('hybrid')) return 'HYBRID';
    if (f.includes('flex')) return 'FLEX';
    return 'GASOLINE';
}

function mapBodyStyle(style?: string): string {
    if (!style) return 'OTHER';
    const s = style.toUpperCase().trim();

    const validStyles = [
        'CONVERTIBLE', 'COUPE', 'CROSSOVER', 'HATCHBACK',
        'MINIBUS', 'MINIVAN', 'PICKUP', 'SEDAN', 'SUV',
        'TRUCK', 'VAN', 'WAGON', 'OTHER'
    ];

    if (validStyles.includes(s)) return s;

    if (s.includes('SPORT') && s.includes('UTILITY')) return 'SUV';
    if (s.includes('MPV') || s.includes('MULTIPURPOSE')) return 'MINIVAN';

    return 'OTHER';
}

function mapDrivetrain(transmission?: string): string {
    if (!transmission) return 'FWD';
    const t = transmission.toUpperCase();

    if (t.includes('4WD') || t.includes('4X4')) return '4WD';
    if (t.includes('AWD')) return 'AWD';
    if (t.includes('RWD')) return 'RWD';

    return 'FWD';
}

export { createDealer, inviteDealerMember, acceptDealerInvite, listMyDealers, decodeVehicleVin, saveInventoryVehicle, createMetaInventoryFeed, metaInventoryFeed, createR2VehicleUpload, getPublicInventory, getPublicVehicle } from "./dealers";
