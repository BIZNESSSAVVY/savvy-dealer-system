import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, type DocumentData } from "firebase-admin/firestore";
import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";

if (getApps().length === 0) initializeApp();
const db = getFirestore();

type Role = "owner" | "admin" | "sales" | "inventory";
const validRoles: Role[] = ["owner", "admin", "sales", "inventory"];
const functionsBaseUrl = `https://us-central1-${process.env.GCLOUD_PROJECT || "savvy-dealer-platform"}.cloudfunctions.net`;
const appBaseUrl = (process.env.APP_BASE_URL || "https://savvy-dealer-platform.netlify.app").replace(/\/$/, "");
const clean = (value: unknown, max = 120) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

function requireUser(request: { auth?: { uid: string; token: Record<string, unknown> } | null }) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in is required.");
  return request.auth;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function requireManager(dealerId: string, uid: string) {
  const member = await db.doc(`dealers/${dealerId}/members/${uid}`).get();
  const data = member.data();
  if (!member.exists || data?.active !== true || !["owner", "admin"].includes(data.role)) {
    throw new HttpsError("permission-denied", "An active dealership owner or admin is required.");
  }
  return data.role as "owner" | "admin";
}

/** Creates the dealer and its first owner membership atomically. */
const createDealerHandler = async (request: CallableRequest<Record<string, unknown>>) => {
  const user = requireUser(request);
  // Accept the field names used by both the registration page and older signup clients.
  const name = clean(request.data?.name ?? request.data?.dealerName ?? request.data?.dealershipName, 100);
  const managerPhone = normalizePhone(request.data?.managerPhone ?? request.data?.contactPhone ?? request.data?.phone);
  const websiteUrl = clean(request.data?.websiteUrl, 500);
  const googleReviewUrl = clean(request.data?.googleReviewUrl, 500);
  let websiteHost = "";
  if (websiteUrl) {
    try {
      const parsed = new URL(websiteUrl);
      if (parsed.protocol !== "https:" || !parsed.hostname) throw new Error("invalid URL");
      websiteHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      throw new HttpsError("invalid-argument", "Dealership website must be a valid HTTPS URL.");
    }
  }
  if (googleReviewUrl && !/^https:\/\//i.test(googleReviewUrl)) {
    throw new HttpsError("invalid-argument", "Google review URL must use HTTPS.");
  }
  if (name.length < 2 || !managerPhone) {
    throw new HttpsError("invalid-argument", "Dealership name and a valid contact phone are required.");
  }
  // The request ID is an internal idempotency key, not a field the user should have to supply.
  const suppliedRequestId = clean(request.data?.requestId ?? request.data?.registrationRequestId, 80);
  const requestId = /^[A-Za-z0-9-]{16,80}$/.test(suppliedRequestId) ? suppliedRequestId : randomUUID();

  // A retry after a network/lookup failure must return the original dealership,
  // not create a second dealership for the same registration attempt.
  const requestRef = db.doc(`dealer_creation_requests/${hashToken(`${user.uid}:${requestId}`)}`);
  const dealerId = await db.runTransaction(async (transaction) => {
    const priorRequest = await transaction.get(requestRef);
    const priorDealerId = priorRequest.data()?.dealerId;
    if (priorRequest.exists && typeof priorDealerId === "string") return priorDealerId;

    const hostRef = websiteHost ? db.doc(`website_host_index/${websiteHost}`) : null;
    if (hostRef) {
      const existingHost = await transaction.get(hostRef);
      if (existingHost.exists) {
        throw new HttpsError("already-exists", "This website domain is already connected to a dealership.");
      }
    }

    const dealerRef = db.collection("dealers").doc();
    const memberRef = dealerRef.collection("members").doc(user.uid);
    const activityRef = dealerRef.collection("activity").doc();
    transaction.create(dealerRef, {
      name,
      phone: managerPhone,
      managerPhone,
      managerEmail: clean(user.token.email, 254).toLowerCase(),
      websiteUrl,
      websiteHost,
      googleReviewUrl,
      createdBy: user.uid,
      createdAt: FieldValue.serverTimestamp(),
      status: "active"
    });
    transaction.create(memberRef, {
      uid: user.uid,
      role: "owner",
      displayName: clean(user.token.name, 120),
      email: clean(user.token.email, 254).toLowerCase(),
      active: true,
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.create(activityRef, {
      type: "dealer.created",
      actorUid: user.uid,
      createdAt: FieldValue.serverTimestamp()
    });
    if (hostRef) transaction.create(hostRef, { host: websiteHost, dealerId: dealerRef.id });
    transaction.create(requestRef, {
      uid: user.uid,
      dealerId: dealerRef.id,
      createdAt: FieldValue.serverTimestamp()
    });
    return dealerRef.id;
  });
  return { dealerId };
};

// New callable name avoids stale deployed createDealer endpoints from the earlier onboarding build.
export const registerDealership = onCall(createDealerHandler);
export const createDealer = onCall(createDealerHandler);

export const connectDealerWebsite = onCall(async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const websiteUrl = clean(request.data?.websiteUrl, 500);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) || !websiteUrl) {
    throw new HttpsError("invalid-argument", "A dealership and HTTPS website URL are required.");
  }
  let websiteHost: string;
  try {
    const parsed = new URL(websiteUrl);
    if (parsed.protocol !== "https:" || !parsed.hostname) throw new Error("invalid URL");
    websiteHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    throw new HttpsError("invalid-argument", "Dealership website must be a valid HTTPS URL.");
  }
  await requireManager(dealerId, user.uid);
  const dealerRef = db.doc(`dealers/${dealerId}`);
  const newHostRef = db.doc(`website_host_index/${websiteHost}`);
  await db.runTransaction(async (transaction) => {
    const dealerSnapshot = await transaction.get(dealerRef);
    const newHost = await transaction.get(newHostRef);
    if (!dealerSnapshot.exists || dealerSnapshot.data()?.status !== "active") {
      throw new HttpsError("not-found", "Dealership not found.");
    }
    if (newHost.exists && newHost.data()?.dealerId !== dealerId) {
      throw new HttpsError("already-exists", "This website domain is already connected to another dealership.");
    }
    const oldHost = clean(dealerSnapshot.data()?.websiteHost, 253).toLowerCase();
    const oldHostRef = oldHost && oldHost !== websiteHost
      ? db.doc(`website_host_index/${oldHost}`)
      : null;
    const oldHostSnapshot = oldHostRef ? await transaction.get(oldHostRef) : null;
    if (oldHostRef && oldHostSnapshot?.exists && oldHostSnapshot.data()?.dealerId === dealerId) {
      transaction.delete(oldHostRef);
    }
    transaction.set(newHostRef, { host: websiteHost, dealerId });
    transaction.update(dealerRef, { websiteUrl, websiteHost, websiteUpdatedAt: FieldValue.serverTimestamp() });
  });
  return { websiteHost };
});

/** Issues a single-use, seven-day invitation. The raw token is returned once for delivery by a trusted email service. */
export const inviteDealerMember = onCall(async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const email = clean(request.data?.email, 254).toLowerCase();
  const requestedRole = clean(request.data?.role, 20) as Role;
  if (!dealerId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validRoles.includes(requestedRole)) {
    throw new HttpsError("invalid-argument", "A valid dealer, email, and role are required.");
  }
  const callerRole = await requireManager(dealerId, user.uid);
  if (requestedRole === "owner" || (requestedRole === "admin" && callerRole !== "owner")) {
    throw new HttpsError("permission-denied", "Only an owner can invite an admin; ownership cannot be granted by invitation.");
  }
  const dealerSnapshot = await db.doc(`dealers/${dealerId}`).get();
  const dealer = dealerSnapshot.data();
  if (!dealerSnapshot.exists || dealer?.status !== "active") {
    throw new HttpsError("not-found", "Dealership not found.");
  }
  const token = randomBytes(32).toString("base64url");
  const inviteId = hashToken(token);
  const invitationRef = db.doc(`dealers/${dealerId}/invitations/${inviteId}`);
  await invitationRef.create({
    email,
    role: requestedRole,
    invitedBy: user.uid,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    acceptedAt: null
  });
  const invitationUrl = `${appBaseUrl}/admin/invite?dealerId=${encodeURIComponent(dealerId)}&token=${encodeURIComponent(token)}`;
  try {
    await sendDealerEmail(email, `Invitation to ${clean(dealer.name, 100)}`,
      `You have been invited to join ${clean(dealer.name, 100)} as a ${requestedRole}. Accept this invitation within 7 days: ${invitationUrl}`);
  } catch (error) {
    await invitationRef.delete();
    console.error("Dealership invitation delivery failed:", error instanceof Error ? error.message : "Unknown error");
    throw new HttpsError("unavailable", "The invitation could not be emailed. Check the dealership email configuration and try again.");
  }
  return { sent: true, email, role: requestedRole, expiresInDays: 7 };
});

/** Accepts an invitation only when the signed-in, verified email matches. */
export const acceptDealerInvite = onCall(async (request) => {
  const user = requireUser(request);
  if (user.token.email_verified !== true) {
    throw new HttpsError("failed-precondition", "Verify your email before accepting an invitation.");
  }
  const dealerId = clean(request.data?.dealerId, 128);
  const token = clean(request.data?.token, 128);
  const email = clean(user.token.email, 254).toLowerCase();
  if (!dealerId || token.length < 32 || !email) {
    throw new HttpsError("invalid-argument", "A valid invitation and verified email are required.");
  }
  const inviteRef = db.doc(`dealers/${dealerId}/invitations/${hashToken(token)}`);
  const memberRef = db.doc(`dealers/${dealerId}/members/${user.uid}`);
  const activityRef = db.collection(`dealers/${dealerId}/activity`).doc();
  await db.runTransaction(async (tx) => {
    const [invite, member] = await Promise.all([tx.get(inviteRef), tx.get(memberRef)]);
    const data = invite.data();
    if (!invite.exists || !data || data.acceptedAt || data.email !== email ||
        !(data.expiresAt?.toDate?.() instanceof Date) || data.expiresAt.toDate().getTime() <= Date.now()) {
      throw new HttpsError("permission-denied", "This invitation is invalid, expired, or already used.");
    }
    if (member.exists && member.data()?.active === true) {
      throw new HttpsError("already-exists", "You already have active access to this dealership.");
    }
    tx.set(memberRef, {
      uid: user.uid,
      role: data.role,
      displayName: clean(user.token.name, 120),
      email,
      active: true,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.update(inviteRef, { acceptedAt: FieldValue.serverTimestamp(), acceptedBy: user.uid });
    tx.create(activityRef, {
      type: "member.invited.accepted",
      actorUid: user.uid,
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { dealerId, accepted: true };
});

/** Returns the signed-in user's dealership memberships, including legacy member docs keyed by UID. */
export const listMyDealers = onCall(async (request) => {
  const user = requireUser(request);
  const byDealerId = new Map<string, { dealerId: string; name: string; role: Role }>();

  // Current membership records include uid and active fields, so use the indexed collection-group query first.
  try {
    const memberships = await db.collectionGroup("members").where("uid", "==", user.uid).get();
    for (const member of memberships.docs) {
      const data = member.data();
      const dealerRef = member.ref.parent.parent;
      const role = clean(data.role, 20) as Role;
      if (!dealerRef || data.active !== true || !validRoles.includes(role)) continue;
      const dealer = await dealerRef.get();
      if (!dealer.exists || dealer.data()?.status !== "active") continue;
      byDealerId.set(dealer.id, { dealerId: dealer.id, name: clean(dealer.data()?.name, 100), role });
    }
  } catch (error) {
    // A missing collection-group index must not make existing dealers appear to be new accounts.
    console.warn("Indexed dealership membership lookup failed; using UID document fallback.", error);
  }

  // Older accounts may have /dealers/{dealerId}/members/{uid} documents without a uid field.
  if (byDealerId.size === 0) {
    const dealers = await db.collection("dealers").get();
    const legacyMemberships = await Promise.all(dealers.docs.map(async (dealer) => {
      const member = await dealer.ref.collection("members").doc(user.uid).get();
      if (!member.exists) return null;
      const data = member.data() ?? {};
      const role = clean(data.role, 20) as Role;
      if (data.active === false || !validRoles.includes(role)) return null;
      if (dealer.data().status && dealer.data().status !== "active") return null;
      // Normalize a valid legacy UID-keyed membership so Firestore rules recognize it.
      if (data.uid !== user.uid || data.active !== true) {
        await member.ref.set({ uid: user.uid, active: true }, { merge: true });
      }
      return { dealerId: dealer.id, name: clean(dealer.data().name, 100), role };
    }));
    for (const membership of legacyMemberships) {
      if (membership) byDealerId.set(membership.dealerId, membership);
    }
  }

  return { dealerships: [...byDealerId.values()] };
});


const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;
const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
const VIN_VALUES: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
  "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9
};
function hasValidVinCheckDigit(vin: string) {
  const total = [...vin].reduce((sum, char, index) => sum + (VIN_VALUES[char] ?? 0) * VIN_WEIGHTS[index], 0);
  const remainder = total % 11;
  return vin[8] === (remainder === 10 ? "X" : String(remainder));
}

/** Decode VIN specifications through NHTSA vPIC; values are suggestions until reviewed by the dealer. */
export const decodeVehicleVin = onCall({ timeoutSeconds: 30 }, async (request) => {
  requireUser(request);
  const vin = clean(request.data?.vin, 17).toUpperCase();
  if (!VIN_PATTERN.test(vin)) {
    throw new HttpsError("invalid-argument", "Enter a valid 17-character VIN. I, O, and Q are not used.");
  }
  const response = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${encodeURIComponent(vin)}?format=json`);
  if (!response.ok) throw new HttpsError("unavailable", "The vehicle data service is temporarily unavailable. You can still enter the vehicle manually.");
  const body = await response.json() as { Results?: Record<string, string>[] };
  const result = body.Results?.[0];
  if (!result || result.ErrorCode === "1" || !result.Make || !result.Model || !result.ModelYear) {
    throw new HttpsError("not-found", "The VIN could not be decoded into reliable vehicle details. Check the VIN or enter the details manually.");
  }
  return {
    vin,
    checkDigitValid: hasValidVinCheckDigit(vin),
    source: "NHTSA vPIC",
    decodedAt: new Date().toISOString(),
    year: result.ModelYear || "",
    make: result.Make || "",
    model: result.Model || "",
    trim: result.Trim || result.Series || "",
    bodyStyle: result.BodyClass || "",
    engine: [result.DisplacementL ? `${result.DisplacementL}L` : "", result.EngineCylinders ? `${result.EngineCylinders}-cylinder` : "", result.EngineModel || ""].filter(Boolean).join(" "),
    transmission: result.TransmissionStyle || "",
    drivetrain: result.DriveType || "",
    fuelType: result.FuelTypePrimary || "",
    vehicleType: result.VehicleType || "",
    fields: {
      year: Boolean(result.ModelYear), make: Boolean(result.Make), model: Boolean(result.Model),
      trim: Boolean(result.Trim || result.Series), bodyStyle: Boolean(result.BodyClass),
      engine: Boolean(result.DisplacementL || result.EngineCylinders || result.EngineModel),
      transmission: Boolean(result.TransmissionStyle), drivetrain: Boolean(result.DriveType),
      fuelType: Boolean(result.FuelTypePrimary)
    }
  };
});

/** Saves inventory data with a server-side duplicate-VIN check to prevent simultaneous duplicate entries. */
export const saveInventoryVehicle = onCall(async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const vehicleId = clean(request.data?.vehicleId, 128);
  const create = request.data?.create === true;
  const data = request.data?.vehicle as Record<string, unknown> | undefined;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(vehicleId) || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Dealership, vehicle ID, and vehicle details are required.");
  }
  const member = await db.doc(`dealers/${dealerId}/members/${user.uid}`).get();
  if (!member.exists || member.data()?.active !== true || !["owner", "admin", "inventory"].includes(String(member.data()?.role))) {
    throw new HttpsError("permission-denied", "You do not have permission to manage this dealership's inventory.");
  }
  const vin = clean(data.vin, 17).toUpperCase();
  if (vin && !VIN_PATTERN.test(vin)) throw new HttpsError("invalid-argument", "VIN must contain 17 valid characters.");
  const images = Array.isArray(data.images)
    ? data.images.filter((image): image is string => typeof image === "string" && /^https:\/\//i.test(image)).slice(0, 10)
    : [];
  const features = Array.isArray(data.features)
    ? data.features.filter((item): item is string => typeof item === "string").slice(0, 50)
    : [];
  const options = Array.isArray(data.options)
    ? data.options.filter((item): item is string => typeof item === "string").slice(0, 50)
    : [];
  const payload = {
    vin, year: Number(data.year), make: clean(data.make, 40), model: clean(data.model, 60),
    trim: clean(data.trim, 60), mileage: Number(data.mileage), price: Number(data.price),
    status: ["available", "pending", "sold"].includes(String(data.status)) ? data.status : "available",
    color: clean(data.color, 40), exteriorColor: clean(data.exteriorColor, 40),
    interiorColor: clean(data.interiorColor, 40), stockNumber: clean(data.stockNumber, 40),
    condition: clean(data.condition, 40), isNew: data.isNew === true, isFeatured: data.isFeatured === true,
    mpg: clean(data.mpg, 80), description: clean(data.description, 1200),
    bodyStyle: clean(data.bodyStyle, 80), engine: clean(data.engine, 100),
    transmission: clean(data.transmission, 80), drivetrain: clean(data.drivetrain, 60),
    fuelType: clean(data.fuelType, 60), vinSource: clean(data.vinSource, 40),
    vinCheckDigitValid: data.vinCheckDigitValid === true,
    decodedFields: Array.isArray(data.decodedFields) ? data.decodedFields.filter((field): field is string => typeof field === "string").slice(0, 20) : [],
    images, features, options,
    updatedAt: FieldValue.serverTimestamp()
  };
  if (!payload.make || !payload.model || !Number.isInteger(payload.year) || payload.year < 1900 || payload.year > 2100 ||
      !Number.isFinite(payload.mileage) || payload.mileage < 0 || !Number.isFinite(payload.price) || payload.price < 0) {
    throw new HttpsError("invalid-argument", "Year, make, model, mileage, and price must be valid.");
  }
  const inventory = db.collection(`dealers/${dealerId}/inventory`);
  const target = vehicleId ? inventory.doc(vehicleId) : inventory.doc();
  await db.runTransaction(async (tx) => {
    const duplicateQuery = vin ? inventory.where("vin", "==", vin) : null;
    const vinIndex = vin ? db.doc(`dealers/${dealerId}/inventory_vin_index/${vin}`) : null;
    const existingSnapshot = await tx.get(target);
    const previousVin = existingSnapshot.exists ? clean(existingSnapshot.data()?.vin, 17).toUpperCase() : "";
    const previousVinIndex = previousVin && previousVin !== vin
      ? db.doc(`dealers/${dealerId}/inventory_vin_index/${previousVin}`)
      : null;
    const duplicates = duplicateQuery ? await tx.get(duplicateQuery) : null;
    const [currentVinIndex, oldVinIndex] = await Promise.all([
      vinIndex ? tx.get(vinIndex) : Promise.resolve(null),
      previousVinIndex ? tx.get(previousVinIndex) : Promise.resolve(null)
    ]);
    if (create && existingSnapshot.exists) throw new HttpsError("already-exists", "This inventory record already exists.");
    if (!create && !existingSnapshot.exists) throw new HttpsError("not-found", "This inventory record no longer exists.");
    if (currentVinIndex?.exists && currentVinIndex.data()?.vehicleId !== target.id) {
      throw new HttpsError("already-exists", "This VIN is already listed in this dealership's inventory.");
    }
    if (duplicates?.docs.some((item) => item.id !== target.id)) {
      throw new HttpsError("already-exists", "This VIN is already listed in this dealership's inventory.");
    }
    const record = create
      ? { ...payload, createdAt: FieldValue.serverTimestamp(), createdBy: user.uid }
      : { ...payload };
    if (previousVinIndex && oldVinIndex?.exists && oldVinIndex.data()?.vehicleId === target.id) {
      tx.delete(previousVinIndex);
    }
    tx.set(target, record, { merge: !create });
    if (vinIndex) tx.set(vinIndex, { vehicleId: target.id, updatedAt: FieldValue.serverTimestamp() });
  });
  return { vehicleId: target.id, saved: true };
});

export const deleteInventoryVehicle = onCall(async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const vehicleId = clean(request.data?.vehicleId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) || !/^[A-Za-z0-9_-]{1,128}$/.test(vehicleId)) {
    throw new HttpsError("invalid-argument", "A valid dealership and vehicle are required.");
  }
  const member = await db.doc(`dealers/${dealerId}/members/${user.uid}`).get();
  if (!member.exists || member.data()?.active !== true ||
      !["owner", "admin", "inventory"].includes(String(member.data()?.role))) {
    throw new HttpsError("permission-denied", "You do not have permission to manage this dealership's inventory.");
  }
  const vehicleRef = db.doc(`dealers/${dealerId}/inventory/${vehicleId}`);
  let imageUrls: string[] = [];
  await db.runTransaction(async (transaction) => {
    const vehicle = await transaction.get(vehicleRef);
    if (!vehicle.exists) throw new HttpsError("not-found", "This inventory record no longer exists.");
    const data = vehicle.data() || {};
    imageUrls = Array.isArray(data.images)
      ? data.images.filter((image): image is string => typeof image === "string")
      : [];
    const vin = clean(data.vin, 17).toUpperCase();
    const vinRef = vin ? db.doc(`dealers/${dealerId}/inventory_vin_index/${vin}`) : null;
    const vinIndex = vinRef ? await transaction.get(vinRef) : null;
    if (vinRef && vinIndex?.exists && vinIndex.data()?.vehicleId === vehicleId) transaction.delete(vinRef);
    transaction.delete(vehicleRef);
  });
  const cleanup = await Promise.allSettled(imageUrls.map((imageUrl) =>
    deleteR2ImageObject(dealerId, vehicleId, imageUrl)
  ));
  const storageCleanupComplete = cleanup.every((result) => result.status === "fulfilled");
  if (!storageCleanupComplete) {
    console.error(`Inventory vehicle ${vehicleId} deleted, but one or more R2 images could not be cleaned up.`);
  }
  return { deleted: true, storageCleanupComplete };
});

export const completeVehicleSale = onCall(async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const vehicleId = clean(request.data?.vehicleId, 128);
  const customerName = clean(request.data?.customerName, 120);
  const customerPhone = normalizePhone(request.data?.customerPhone);
  const requestFeedback = request.data?.requestFeedback === true;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(vehicleId) || !customerName || !customerPhone) {
    throw new HttpsError("invalid-argument", "A valid vehicle, customer name, and phone number are required.");
  }
  const member = await db.doc(`dealers/${dealerId}/members/${user.uid}`).get();
  if (!member.exists || member.data()?.active !== true ||
      !["owner", "admin", "sales"].includes(String(member.data()?.role))) {
    throw new HttpsError("permission-denied", "You do not have permission to record a sale for this dealership.");
  }
  const vehicleRef = db.doc(`dealers/${dealerId}/inventory/${vehicleId}`);
  const saleRef = db.collection(`dealers/${dealerId}/sold_vehicles`).doc();
  await db.runTransaction(async (transaction) => {
    const vehicle = await transaction.get(vehicleRef);
    if (!vehicle.exists) throw new HttpsError("not-found", "This vehicle is no longer in inventory.");
    const data = vehicle.data() || {};
    const vin = clean(data.vin, 17).toUpperCase();
    const vinRef = vin ? db.doc(`dealers/${dealerId}/inventory_vin_index/${vin}`) : null;
    const vinIndex = vinRef ? await transaction.get(vinRef) : null;
    transaction.create(saleRef, {
      vehicleId,
      customerName,
      customerPhone,
      requestFeedback,
      feedbackSent: false,
      vin: clean(data.vin, 17),
      year: data.year || 0,
      make: clean(data.make, 40),
      model: clean(data.model, 60),
      price: Number(data.price) || 0,
      mileage: Number(data.mileage) || 0,
      stockNumber: clean(data.stockNumber, 40),
      dateSold: new Date().toISOString(),
      createdAt: FieldValue.serverTimestamp(),
      images: Array.isArray(data.images) ? data.images.slice(0, 10) : [],
      isNew: data.isNew === true,
      isFeatured: data.isFeatured === true
    });
    if (vinRef && vinIndex?.exists && vinIndex.data()?.vehicleId === vehicleId) transaction.delete(vinRef);
    transaction.delete(vehicleRef);
  });
  return { saleId: saleRef.id };
});



function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}
function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function presignR2Request(
  method: "PUT" | "DELETE",
  objectKey: string,
  config: { accountId: string; bucket: string; accessKeyId: string; secretAccessKey: string },
  contentType?: string
) {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const region = "auto";
  const service = "s3";
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const credential = `${config.accessKeyId}/${scope}`;
  const canonicalUri = `/${awsEncode(config.bucket)}/${objectKey.split("/").map(awsEncode).join("/")}`;
  const signedHeaders = contentType ? "content-type;host" : "host";
  const params: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", credential],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", "300"],
    ["X-Amz-SignedHeaders", signedHeaders]
  ];
  const canonicalQuery = params
    .map(([key, value]) => [awsEncode(key), awsEncode(value)] as [string, string])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const canonicalHeaders = contentType
    ? `content-type:${contentType}\nhost:${host}`
    : `host:${host}`;
  const canonicalRequest = [
    method, canonicalUri, canonicalQuery, canonicalHeaders, "", signedHeaders, "UNSIGNED-PAYLOAD"
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const dateKey = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, service);
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

function getR2Config() {
  const config = {
    accountId: process.env.R2_ACCOUNT_ID || "",
    bucket: process.env.R2_BUCKET_NAME || "",
    accessKeyId: process.env.R2_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "",
    publicBaseUrl: (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "")
  };
  if (!config.accountId || !config.bucket || !config.accessKeyId || !config.secretAccessKey ||
      !/^https:\/\//i.test(config.publicBaseUrl)) {
    throw new HttpsError("failed-precondition", "Cloudflare R2 storage is not configured on the server.");
  }
  return config;
}

async function deleteR2ImageObject(dealerId: string, vehicleId: string, imageUrl: string) {
  const config = getR2Config();
  let baseUrl: URL;
  let sourceUrl: URL;
  try {
    baseUrl = new URL(config.publicBaseUrl);
    sourceUrl = new URL(imageUrl);
  } catch {
    throw new HttpsError("invalid-argument", "The image URL is invalid.");
  }
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  const objectPathPrefix = `${basePath}/`;
  if (sourceUrl.origin !== baseUrl.origin || !sourceUrl.pathname.startsWith(objectPathPrefix)) {
    return false;
  }

  let objectKey: string;
  try {
    objectKey = sourceUrl.pathname.slice(objectPathPrefix.length)
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
  } catch {
    throw new HttpsError("invalid-argument", "The image URL path is invalid.");
  }
  const expectedPrefix = `dealers/${dealerId}/vehicles/${vehicleId}/`;
  if (!objectKey.startsWith(expectedPrefix) || objectKey.split("/").some((part) => part === "." || part === "..") ||
      !/^[A-Za-z0-9-]+\.(?:jpg|png|webp|avif)$/i.test(objectKey.slice(expectedPrefix.length))) {
    throw new HttpsError("permission-denied", "This image does not belong to the selected dealership and vehicle.");
  }

  const response = await fetch(presignR2Request("DELETE", objectKey, config), { method: "DELETE" });
  if (!response.ok) {
    console.error("R2 image deletion failed with status", response.status);
    throw new HttpsError("unavailable", "The image could not be deleted from storage. Try again.");
  }
  return true;
}


const publicVehicleFields = [
  "make", "model", "year", "price", "mileage", "engine", "transmission", "fuelType",
  "exteriorColor", "interiorColor", "vin", "stockNumber", "condition", "isNew",
  "isFeatured", "description", "images", "features", "options", "drivetrain", "mpg",
  "bodyStyle", "trim", "publicUrl"
] as const;
function toPublicVehicle(data: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const field of publicVehicleFields) {
    const value = data[field];
    if (value !== undefined && value !== null) result[field] = value;
  }
  result.images = Array.isArray(result.images)
    ? result.images.filter((item): item is string => typeof item === "string" && /^https:\/\//i.test(item)).slice(0, 10)
    : [];
  result.features = Array.isArray(result.features) ? result.features.filter((item): item is string => typeof item === "string").slice(0, 50) : [];
  result.options = Array.isArray(result.options) ? result.options.filter((item): item is string => typeof item === "string").slice(0, 50) : [];
  return result;
}

/** Public read API exposes only display-safe fields, never internal dealership records. */
export const getPublicInventory = onRequest({ cors: true, maxInstances: 20 }, async (req, res) => {
  if (req.method !== "GET") { res.status(405).json({ error: "Method not allowed" }); return; }
  const dealerId = clean(req.query.dealerId, 128);
  if (!dealerId) { res.status(400).json({ error: "A dealership is required." }); return; }
  try {
    const dealer = await db.doc(`dealers/${dealerId}`).get();
    if (!dealer.exists || dealer.data()?.status !== "active") { res.status(404).json({ error: "Dealership not found." }); return; }
    const snapshot = await db.collection(`dealers/${dealerId}/inventory`).get();
    const vehicles = snapshot.docs.flatMap((document) => {
      const data = document.data();
      if (data.status && data.status !== "available") return [];
      return [{ id: document.id, ...toPublicVehicle(data) }];
    });
    res.set("Cache-Control", "public, max-age=60, s-maxage=60");
    res.status(200).json({ vehicles });
  } catch (error) {
    console.error("Public inventory read failed:", error instanceof Error ? error.message : "Unknown error");
    res.status(500).json({ error: "Unable to load inventory." });
  }
});

export const getPublicVehicle = onRequest({ cors: true, maxInstances: 20 }, async (req, res) => {
  if (req.method !== "GET") { res.status(405).json({ error: "Method not allowed" }); return; }
  const dealerId = clean(req.query.dealerId, 128);
  const vehicleId = clean(req.query.vehicleId, 128);
  if (!dealerId || !vehicleId) { res.status(400).json({ error: "A dealership and vehicle are required." }); return; }
  try {
    const dealer = await db.doc(`dealers/${dealerId}`).get();
    if (!dealer.exists || dealer.data()?.status !== "active") { res.status(404).json({ error: "Dealership not found." }); return; }
    const vehicle = await db.doc(`dealers/${dealerId}/inventory/${vehicleId}`).get();
    const data = vehicle.data();
    if (!vehicle.exists || !data || (data.status && data.status !== "available")) {
      res.status(404).json({ error: "Vehicle not found." });
      return;
    }
    res.set("Cache-Control", "public, max-age=60, s-maxage=60");
    res.status(200).json({ vehicle: { id: vehicle.id, ...toPublicVehicle(data) } });
  } catch (error) {
    console.error("Public vehicle read failed:", error instanceof Error ? error.message : "Unknown error");
    res.status(500).json({ error: "Unable to load vehicle." });
  }
});

/** Resolves a public dealership from its custom domain so one storefront build can serve many dealers. */
export const resolvePublicDealer = onRequest({ cors: true, maxInstances: 20 }, async (req, res) => {
  res.set("Cache-Control", "public, max-age=60, s-maxage=60");
  if (req.method !== "GET") { res.status(405).json({ error: "Method not allowed" }); return; }
  const rawHost = clean(req.query.host, 253).toLowerCase().replace(/:\d+$/, "");
  const host = rawHost.replace(/^www\./, "");
  const isLocalHost = host === "localhost" || host === "127.0.0.1";
  const isNetlifyHost = host.endsWith(".netlify.app") || host.endsWith(".netlify.live");
  if (!host || (!isLocalHost && !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))) {
    res.status(400).json({ error: "A valid dealership website host is required." });
    return;
  }
  try {
    const matches = await db.collection("dealers").where("websiteHost", "==", host).limit(2).get();
    const activeDealers = matches.docs.filter((document) => document.data().status === "active");
    if (activeDealers.length > 1) {
      res.status(409).json({ error: "This domain is connected to multiple dealerships." });
      return;
    }
    let dealerId = activeDealers[0]?.id || "";
    let dealer: DocumentData | null = activeDealers[0]?.data() ?? null;
    if (!dealerId && (isNetlifyHost || isLocalHost)) {
      const fallbackDealerId = clean(req.query.dealerId, 128);
      if (/^[A-Za-z0-9_-]{1,128}$/.test(fallbackDealerId)) {
        const fallback = await db.doc(`dealers/${fallbackDealerId}`).get();
        const fallbackDealer = fallback.data();
        if (fallback.exists && fallbackDealer?.status === "active") {
          dealerId = fallback.id;
          dealer = fallbackDealer;
        }
      }
    }
    if (!dealerId || !dealer) {
      res.status(404).json({ error: "No active dealership is connected to this domain." });
      return;
    }
    res.status(200).json({
      dealerId,
      name: clean(dealer.name, 100),
      phone: clean(dealer.managerPhone || dealer.phone, 40),
      websiteUrl: clean(dealer.websiteUrl, 500)
    });
  } catch (error) {
    console.error("Public dealership resolution failed:", error instanceof Error ? error.message : "Unknown error");
    res.status(500).json({ error: "Unable to resolve this dealership website." });
  }
});



function normalizePhone(value: unknown): string {
  const raw = clean(value, 40);
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return "";
  return raw.startsWith("+") ? `+${digits}` : (digits.startsWith("1") ? `+${digits}` : `+1${digits}`);
}
function escapeEmailHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char] ?? char);
}
export async function enforceRateLimit(
  dealerId: string,
  request: { ip?: string },
  scope: string,
  limit = 8
) {
  const ip = request.ip || "unknown";
  const bucket = Math.floor(Date.now() / (15 * 60 * 1000));
  const ref = db.doc(`dealers/${dealerId}/request_rate_limits/${hashToken(`${scope}:${ip}`)}`);
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(ref);
    const currentBucket = Number(current.data()?.bucket || -1);
    const count = currentBucket === bucket ? Number(current.data()?.count || 0) : 0;
    if (count >= limit) throw new HttpsError("resource-exhausted", "Too many requests. Please try again later.");
    transaction.set(ref, { bucket, count: count + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}
async function getDealerManagerEmail(dealerId: string, dealer: Record<string, unknown>): Promise<string> {
  const direct = clean(dealer.managerEmail || dealer.ownerEmail, 254).toLowerCase();
  if (direct) return direct;
  const owners = await db.collection(`dealers/${dealerId}/members`)
    .where("role", "==", "owner").where("active", "==", true).limit(1).get();
  return clean(owners.docs[0]?.data()?.email, 254).toLowerCase();
}
async function sendDealerSms(to: string, message: string) {
  const apiKey = process.env.TELNYX_API_KEY || "";
  const from = process.env.TELNYX_FROM_NUMBER || "";
  if (!apiKey || !from || !to) throw new Error("Telnyx is not configured for this dealership.");
  const response = await fetch("https://api.telnyx.com/v2/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to, text: message })
  });
  if (!response.ok) throw new Error(`Telnyx delivery failed with status ${response.status}`);
}
async function sendDealerEmail(to: string, subject: string, textBody: string, htmlBody?: string) {
  const apiKey = process.env.RESEND_API_KEY || "";
  const from = process.env.RESEND_FROM_EMAIL || "";
  if (!apiKey || !from || !to) throw new Error("Resend is not configured for this dealership.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to: [to], subject, text: textBody, ...(htmlBody ? { html: htmlBody } : {}) })
  });
  if (!response.ok) throw new Error(`Resend delivery failed with status ${response.status}`);
}

/** Retired public endpoint; submissions must use the App Check-protected callable. */
export const sendContactNotifications = onRequest({ cors: true }, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.status(410).json({ error: "This endpoint is retired. Submit contact requests through the dealership website." });
});

const creditApplicationFields = new Set([
  "firstName", "middleName", "lastName", "address1", "address2", "city", "state", "zip",
  "ssn", "dob", "dlNumber", "dlState", "dlExp", "mobilePhone", "homePhone", "email",
  "residenceYears", "residenceMonths", "residenceType", "rentMortgage", "employer",
  "employerType", "monthlyIncome", "occupation", "employerAddress1", "employerAddress2",
  "employerCity", "employerState", "employerZip", "workPhone", "jobYears", "jobMonths",
  "vehicleToFinance", "stockNumber", "year", "make", "model", "trim", "vin", "mileage",
  "checkingAccount", "checkingAccountNumber", "checkingBankName", "checkingBankAddress1",
  "checkingBankAddress2", "checkingBankCity", "checkingBankState", "checkingBankZip",
  "checkingBankPhone", "savingsAccount", "savingsAccountNumber", "savingsBankName",
  "savingsBankAddress1", "savingsBankAddress2", "savingsBankCity", "savingsBankState",
  "savingsBankZip", "savingsBankPhone", "loanTerm", "amountRequired", "downpayment",
  "additionalComments"
]);

/** Stores public credit applications server-side and never sends financial data to notification providers. */
export const submitCreditApplication = onCall({ enforceAppCheck: true, maxInstances: 20 }, async (request) => {
  const dealerId = clean(request.data?.dealerId, 128);
  const application = request.data?.application;
  const textConsent = request.data?.textConsentAcknowledged === true;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) ||
      request.data?.consentAcknowledged !== true ||
      typeof request.data?.textConsentAcknowledged !== "boolean" ||
      !application || typeof application !== "object" || Array.isArray(application)) {
    throw new HttpsError("invalid-argument", "A valid dealership, application, and consent are required.");
  }

  const submitted: Record<string, string> = {};
  for (const [key, value] of Object.entries(application as Record<string, unknown>)) {
    if (!creditApplicationFields.has(key) || typeof value !== "string") {
      throw new HttpsError("invalid-argument", "The application contains unsupported fields.");
    }
    const maxLength = key === "additionalComments" ? 2000 : key === "email" ? 254 : 500;
    if (value.length > maxLength) throw new HttpsError("invalid-argument", `The ${key} field is too long.`);
    submitted[key] = value.trim();
  }
  for (const field of ["firstName", "lastName", "email", "mobilePhone", "ssn", "dob"]) {
    if (!submitted[field]) throw new HttpsError("invalid-argument", "Complete all required application fields.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submitted.email)) {
    throw new HttpsError("invalid-argument", "Enter a valid email address.");
  }

  const dealerSnapshot = await db.doc(`dealers/${dealerId}`).get();
  const dealer = dealerSnapshot.data();
  if (!dealerSnapshot.exists || dealer?.status !== "active") {
    throw new HttpsError("not-found", "Dealership not found.");
  }
  await enforceRateLimit(dealerId, { ip: request.rawRequest.ip }, "credit-application", 4);

  const applicationRef = db.collection(`dealers/${dealerId}/creditApplications`).doc();
  await applicationRef.create({
    ...submitted,
    hasCoBuyer: request.data?.hasCoBuyer === true,
    consentAcknowledged: true,
    textConsentAcknowledged: textConsent,
    submittedAt: FieldValue.serverTimestamp(),
    status: "new"
  });

  const dealerName = clean(dealer.name, 100);
  const managerPhone = normalizePhone(dealer.managerPhone);
  let managerEmail: string;
  try {
    managerEmail = await getDealerManagerEmail(dealerId, dealer);
  } catch (error) {
    console.error("Financing application saved, but manager email lookup failed:", error instanceof Error ? error.message : "Unknown error");
    return { applicationId: applicationRef.id, notificationsSent: false };
  }
  const applicantPhone = normalizePhone(submitted.mobilePhone);
  const applicantEmail = submitted.email.toLowerCase();
  const tasks: Promise<unknown>[] = [];
  if (managerPhone) tasks.push(sendDealerSms(managerPhone,
    `A financing application was submitted to ${dealerName}. Sign in to the dealership dashboard to review it.`));
  if (managerEmail) tasks.push(sendDealerEmail(managerEmail, `New financing application — ${dealerName}`,
    `A financing application was submitted to ${dealerName}. Sign in to the secure dealership dashboard to review it. This notification contains no applicant identity or financial information.`));
  if (textConsent && applicantPhone) tasks.push(sendDealerSms(applicantPhone,
    `Thank you. ${dealerName} received your financing application. The dealership team will contact you about next steps.`));
  if (applicantEmail) tasks.push(sendDealerEmail(applicantEmail, `We received your financing application — ${dealerName}`,
    `Thank you. ${dealerName} received your financing application. The dealership team will contact you about next steps. This email contains no sensitive identity or financial details.`));
  const deliveries = await Promise.all(tasks.map((task) => task.then(() => true, () => false)));
  const failedDeliveries = deliveries.filter((sent) => !sent).length;
  if (failedDeliveries) console.warn(`Financing application ${applicationRef.id} saved; ${failedDeliveries} notification(s) failed.`);
  const hasManagerNotificationDestination = Boolean(managerPhone || managerEmail);
  if (!hasManagerNotificationDestination) console.warn(`Financing application ${applicationRef.id} saved without a manager notification destination.`);
  return { applicationId: applicationRef.id, notificationsSent: hasManagerNotificationDestination && failedDeliveries === 0 };
});

/** Persists contact requests server-side and applies abuse controls to public submissions. */
export const submitContactRequest = onCall({ enforceAppCheck: true, maxInstances: 20 }, async (request) => {
  const dealerId = clean(request.data?.dealerId, 128);
  const name = clean(request.data?.name, 120);
  const email = clean(request.data?.email, 254).toLowerCase();
  const phone = normalizePhone(request.data?.phone);
  const subject = clean(request.data?.subject, 160);
  const message = clean(request.data?.message, 3000);
  const preferredContact = clean(request.data?.preferredContact, 40).toLowerCase();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) || name.length < 1 ||
      (!email && !phone) || message.length < 1 ||
      (preferredContact !== "text" && preferredContact !== "email" && preferredContact !== "phone" && preferredContact !== "")) {
    throw new HttpsError("invalid-argument", "Name, contact details, and a message are required.");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Enter a valid email address.");
  }
  if (preferredContact === "text" && (!phone || request.data?.textConsentAcknowledged !== true)) {
    throw new HttpsError("failed-precondition", "Text contact requires a phone number and explicit consent.");
  }
  if (preferredContact === "email" && !email) {
    throw new HttpsError("failed-precondition", "Email contact requires an email address.");
  }
  const dealerSnapshot = await db.doc(`dealers/${dealerId}`).get();
  const dealer = dealerSnapshot.data();
  if (!dealerSnapshot.exists || dealer?.status !== "active") {
    throw new HttpsError("not-found", "Dealership not found.");
  }
  await enforceRateLimit(dealerId, { ip: request.rawRequest.ip }, "contact-request", 6);
  const submissionRef = db.collection(`dealers/${dealerId}/contact_submissions`).doc();
  await submissionRef.create({
    name, email, phone, subject, message, preferredContact,
    submittedAt: FieldValue.serverTimestamp(), status: "new"
  });

  const managerPhone = normalizePhone(dealer.managerPhone);
  let managerEmail: string;
  try {
    managerEmail = await getDealerManagerEmail(dealerId, dealer);
  } catch (error) {
    console.error("Contact request saved, but manager email lookup failed:", error instanceof Error ? error.message : "Unknown error");
    return { submissionId: submissionRef.id, notificationsSent: false };
  }
  const dealerName = clean(dealer.name, 100);
  const tasks: Promise<unknown>[] = [];
  if (managerPhone) tasks.push(sendDealerSms(managerPhone,
    `New contact request for ${dealerName}. Name: ${name}. Phone: ${phone || "Not provided"}. Email: ${email || "Not provided"}. Subject: ${subject || "General inquiry"}. Message: ${message}`));
  if (managerEmail) tasks.push(sendDealerEmail(managerEmail, `New contact request — ${subject || "General inquiry"}`,
    `New contact request for ${dealerName}. Name: ${name}. Email: ${email}. Phone: ${phone}. Subject: ${subject}. Preferred contact: ${preferredContact}. Message: ${message}`,
    `<h2>New contact request</h2><p><b>Dealership:</b> ${escapeEmailHtml(dealerName)}</p><p><b>Name:</b> ${escapeEmailHtml(name)}</p><p><b>Email:</b> ${escapeEmailHtml(email)}</p><p><b>Phone:</b> ${escapeEmailHtml(phone)}</p><p><b>Subject:</b> ${escapeEmailHtml(subject)}</p><p><b>Message:</b><br>${escapeEmailHtml(message)}</p>`));
  if (preferredContact === "text" && phone) tasks.push(sendDealerSms(phone,
    `Thanks ${name}. We received your message and the ${dealerName} team will follow up.`));
  if (preferredContact === "email" && email) tasks.push(sendDealerEmail(email, `We received your message — ${dealerName}`,
    `Hi ${name}, thank you for contacting ${dealerName}. We received your message and the team will follow up using your preferred contact method.`));
  const deliveries = await Promise.all(tasks.map((task) => task.then(() => true, () => false)));
  const hasManagerNotificationDestination = Boolean(managerPhone || managerEmail);
  if (!hasManagerNotificationDestination) console.warn(`Contact request ${submissionRef.id} saved without a manager notification destination.`);
  return {
    submissionId: submissionRef.id,
    notificationsSent: hasManagerNotificationDestination && deliveries.every(Boolean)
  };
});

/** Public feedback lookup returns only the sale details needed to render the feedback page. */
export const getFeedbackDetails = onRequest({ cors: true, maxInstances: 20 }, async (req, res) => {
  if (req.method !== "GET") { res.status(405).json({ error: "Method not allowed" }); return; }
  const dealerId = clean(req.query.dealerId, 128);
  const token = clean(req.query.token, 128);
  if (!dealerId || token.length < 24) { res.status(400).json({ error: "A valid feedback link is required." }); return; }
  try {
    const dealerRef = db.doc(`dealers/${dealerId}`);
    const dealer = await dealerRef.get();
    if (!dealer.exists || dealer.data()?.status !== "active") { res.status(404).json({ error: "Dealership not found." }); return; }
    await enforceRateLimit(dealerId, req, "feedback", 20);
    const matches = await dealerRef.collection("sold_vehicles").where("feedbackToken", "==", token).limit(1).get();
    if (matches.empty) { res.status(404).json({ error: "This feedback link is invalid or expired." }); return; }
    const sale = matches.docs[0];
    const data = sale.data();
    if (data.feedbackTokenVersion !== 2) { res.status(404).json({ error: "This feedback link is invalid or expired." }); return; }
    if (data.feedbackSubmitted === true) { res.status(409).json({ error: "Feedback has already been submitted." }); return; }
    if (data.feedbackExpiresAt?.toDate?.() instanceof Date &&
        data.feedbackExpiresAt.toDate().getTime() <= Date.now()) {
      res.status(404).json({ error: "This feedback link has expired." });
      return;
    }
    res.set("Cache-Control", "no-store");
    res.status(200).json({
      saleId: sale.id,
      dealerName: clean(dealer.data()?.name, 100),
      googleReviewUrl: clean(dealer.data()?.googleReviewUrl, 500),
      vehicle: [data.year, data.make, data.model].filter(Boolean).join(" ")
    });
  } catch (error) {
    if (error instanceof HttpsError && error.code === "resource-exhausted") { res.status(429).json({ error: error.message }); return; }
    console.error("Feedback lookup failed:", error instanceof Error ? error.message : "Unknown error");
    res.status(500).json({ error: "Unable to load this feedback form." });
  }
});

/** Accepts one feedback submission per sale token and creates the manager alert server-side. */
export const submitCustomerFeedback = onRequest({ cors: true, maxInstances: 20 }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const dealerId = clean(req.body?.dealerId, 128);
  const saleId = clean(req.body?.saleId, 128);
  const token = clean(req.body?.token, 128);
  const sentiment = clean(req.body?.sentiment, 20);
  const feedbackText = clean(req.body?.feedbackText, 2000);
  if (!dealerId || !saleId || token.length < 24 ||
      !["positive", "neutral", "negative"].includes(sentiment) ||
      (sentiment !== "positive" && !feedbackText)) {
    res.status(400).json({ error: "A valid feedback selection and response are required." });
    return;
  }
  try {
    const dealerRef = db.doc(`dealers/${dealerId}`);
    const saleRef = dealerRef.collection("sold_vehicles").doc(saleId);
    const [dealer, sale] = await Promise.all([dealerRef.get(), saleRef.get()]);
    if (!dealer.exists || dealer.data()?.status !== "active" || !sale.exists ||
        sale.data()?.feedbackTokenVersion !== 2 || sale.data()?.feedbackToken !== token ||
        (sale.data()?.feedbackExpiresAt?.toDate?.() instanceof Date &&
          sale.data()?.feedbackExpiresAt.toDate().getTime() <= Date.now())) {
      res.status(404).json({ error: "This feedback link is invalid or expired." });
      return;
    }
    await enforceRateLimit(dealerId, req, "feedback", 20);
    const saleData = sale.data() || {};
    if (saleData.feedbackSubmitted === true) {
      res.status(409).json({ error: "Feedback has already been submitted." });
      return;
    }
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(saleRef);
      const currentData = current.data();
      if (!current.exists || currentData?.feedbackTokenVersion !== 2 ||
          currentData?.feedbackToken !== token || currentData.feedbackSubmitted === true) {
        throw new Error("FEEDBACK_ALREADY_SUBMITTED");
      }
      transaction.update(saleRef, {
        feedbackSubmitted: true,
        feedbackSentiment: sentiment,
        feedbackText: sentiment === "positive" ? "" : feedbackText,
        feedbackSubmittedAt: FieldValue.serverTimestamp(),
        status: sentiment === "negative" ? "needs_followup" : "feedback_submitted"
      });
    });

    let smsSent = false;
    if (sentiment === "negative") {
      const dealerData = dealer.data() || {};
      const managerPhone = clean(dealerData.managerPhone, 40);
      const fromNumber = process.env.TELNYX_FROM_NUMBER || "";
      const apiKey = process.env.TELNYX_API_KEY || "";
      if (managerPhone && fromNumber && apiKey) {
        try {
          const digits = managerPhone.replace(/\D/g, "");
          const to = managerPhone.startsWith("+") ? managerPhone : (digits.startsWith("1") ? `+${digits}` : `+1${digits}`);
          const response = await fetch("https://api.telnyx.com/v2/messages", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              from: fromNumber,
              to,
              text: `Negative customer feedback for ${clean(dealerData.name, 100)}. ${[saleData.year, saleData.make, saleData.model].filter(Boolean).join(" ")}. Sign in to the dealership dashboard to review the feedback.`
            })
          });
          smsSent = response.ok;
        } catch (error) {
          console.error("Manager feedback SMS failed:", error instanceof Error ? error.message : "Unknown error");
        }
      }
      await dealerRef.collection("manager_alerts").add({
        type: "negative_feedback",
        customerName: clean(saleData.customerName, 120),
        customerPhone: clean(saleData.customerPhone, 40),
        vehicle: [saleData.year, saleData.make, saleData.model].filter(Boolean).join(" "),
        feedback: feedbackText,
        createdAt: FieldValue.serverTimestamp(),
        status: "unread",
        priority: "high",
        smsSent
      });
    }
    res.set("Cache-Control", "no-store");
    res.status(200).json({ success: true, smsSent });
  } catch (error) {
    if (error instanceof HttpsError && error.code === "resource-exhausted") { res.status(429).json({ error: error.message }); return; }
    if (error instanceof Error && error.message === "FEEDBACK_ALREADY_SUBMITTED") {
      res.status(409).json({ error: "Feedback has already been submitted." });
      return;
    }
    console.error("Feedback submission failed:", error instanceof Error ? error.message : "Unknown error");
    res.status(500).json({ error: "Unable to submit feedback. Please try again." });
  }
});

/** Issues a short-lived, dealer-scoped R2 PUT URL after checking inventory permissions. */
export const createR2VehicleUpload = onCall({ timeoutSeconds: 15 }, async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const vehicleId = clean(request.data?.vehicleId, 128);
  const contentType = clean(request.data?.contentType, 80).toLowerCase();
  const fileSize = Number(request.data?.fileSize);
  const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  if (!dealerId || !vehicleId || !allowedTypes.has(contentType) ||
      !Number.isFinite(fileSize) || fileSize <= 0 || fileSize > 10 * 1024 * 1024) {
    throw new HttpsError("invalid-argument", "A valid vehicle, supported image type, and image up to 10 MB are required.");
  }
  const member = await db.doc(`dealers/${dealerId}/members/${user.uid}`).get();
  if (!member.exists || member.data()?.active !== true ||
      !["owner", "admin", "inventory"].includes(String(member.data()?.role))) {
    throw new HttpsError("permission-denied", "You do not have permission to upload images for this dealership.");
  }

  const config = getR2Config();
  const extensionByType: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif"
  };
  const objectKey = `dealers/${dealerId}/vehicles/${vehicleId}/${randomUUID()}.${extensionByType[contentType]}`;
  const uploadUrl = presignR2Request("PUT", objectKey, config, contentType);
  const publicUrl = `${config.publicBaseUrl}/${objectKey.split("/").map(awsEncode).join("/")}`;
  return { uploadUrl, publicUrl, objectKey, expiresIn: 300, contentType };
});

/** Removes one R2 image only when it belongs to the caller's dealership and vehicle. */
export const deleteR2VehicleImage = onCall({ timeoutSeconds: 15 }, async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  const vehicleId = clean(request.data?.vehicleId, 128);
  const imageUrl = clean(request.data?.imageUrl, 2048);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(dealerId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(vehicleId) || !imageUrl) {
    throw new HttpsError("invalid-argument", "A valid dealership, vehicle, and image URL are required.");
  }
  const member = await db.doc(`dealers/${dealerId}/members/${user.uid}`).get();
  if (!member.exists || member.data()?.active !== true ||
      !["owner", "admin", "inventory"].includes(String(member.data()?.role))) {
    throw new HttpsError("permission-denied", "You do not have permission to delete images for this dealership.");
  }

  const deleted = await deleteR2ImageObject(dealerId, vehicleId, imageUrl);
  return { deleted, legacyImage: !deleted };
});

/** Creates or rotates a private, dealer-specific Meta catalog feed URL. The raw token is returned once. */
export const createMetaInventoryFeed = onCall(async (request) => {
  const user = requireUser(request);
  const dealerId = clean(request.data?.dealerId, 128);
  if (!dealerId) throw new HttpsError("invalid-argument", "A dealership is required.");
  await requireManager(dealerId, user.uid);
  const token = randomBytes(32).toString("base64url");
  await db.doc(`dealers/${dealerId}`).update({
    metaFeedTokenHash: hashToken(token),
    metaFeedUpdatedAt: FieldValue.serverTimestamp()
  });
  const url = `${functionsBaseUrl}/metaInventoryFeed?dealerId=${encodeURIComponent(dealerId)}&token=${encodeURIComponent(token)}`;
  return { url, rotated: true };
});

function xmlEscape(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char] ?? char);
}
function xmlTag(name: string, value: unknown): string {
  const text = String(value ?? "").trim();
  return text ? `<${name}>${xmlEscape(text)}</${name}>` : "";
}
function metaFuel(value: unknown): string {
  const fuel = String(value ?? "").toLowerCase();
  if (fuel.includes("electric")) return "ELECTRIC";
  if (fuel.includes("diesel")) return "DIESEL";
  if (fuel.includes("hybrid")) return "HYBRID";
  if (fuel.includes("flex")) return "FLEX";
  if (fuel.includes("gas") || fuel.includes("petrol")) return "GASOLINE";
  return "";
}
function metaBodyStyle(value: unknown): string {
  const body = String(value ?? "").toLowerCase();
  if (body.includes("sedan")) return "SEDAN";
  if (body.includes("suv") || body.includes("sport utility")) return "SUV";
  if (body.includes("pickup") || body.includes("truck")) return "PICKUP";
  if (body.includes("coupe")) return "COUPE";
  if (body.includes("convertible")) return "CONVERTIBLE";
  if (body.includes("hatchback")) return "HATCHBACK";
  if (body.includes("wagon")) return "WAGON";
  if (body.includes("van") || body.includes("minivan")) return "MINIVAN";
  return "";
}
function metaDrivetrain(value: unknown): string {
  const drive = String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (drive.includes("4wd") || drive.includes("fourwheel")) return "4X4";
  if (drive.includes("awd") || drive.includes("allwheel")) return "ALL";
  if (drive.includes("rwd") || drive.includes("rearwheel")) return "REAR";
  if (drive.includes("fwd") || drive.includes("frontwheel")) return "FRONT";
  return "";
}

/** Public endpoint for Meta to fetch only the inventory belonging to one authorized dealership. */
export const metaInventoryFeed = onRequest({ cors: false, maxInstances: 10 }, async (req, res) => {
  res.set("Content-Type", "application/xml; charset=utf-8");
  res.set("Cache-Control", "public, max-age=300");
  const dealerId = clean(req.query.dealerId, 128);
  const token = clean(req.query.token, 128);
  if (!dealerId || token.length < 32) {
    res.status(403).send('<?xml version="1.0" encoding="UTF-8"?><error>Forbidden</error>');
    return;
  }
  try {
    const dealerRef = db.doc(`dealers/${dealerId}`);
    const dealerSnapshot = await dealerRef.get();
    const dealer = dealerSnapshot.data();
    if (!dealerSnapshot.exists || !dealer || dealer.status !== "active" ||
        typeof dealer.metaFeedTokenHash !== "string" ||
        hashToken(token) !== dealer.metaFeedTokenHash) {
      res.status(403).send('<?xml version="1.0" encoding="UTF-8"?><error>Forbidden</error>');
      return;
    }
    const [inventorySnapshot] = await Promise.all([
      db.collection(`dealers/${dealerId}/inventory`).where("status", "==", "available").get()
    ]);
    const dealerName = clean(dealer.name, 100);
    const dealerPhone = clean(dealer.phone, 40);
    const dealerAddress = clean(dealer.address, 200);
    const dealerWebsite = clean(dealer.websiteUrl, 500).replace(/\/$/, "");
    const listings = inventorySnapshot.docs.flatMap((document) => {
      const vehicle = document.data();
      const listingUrl = clean(vehicle.publicUrl, 1000) ||
        (dealerWebsite ? `${dealerWebsite}/inventory/${encodeURIComponent(document.id)}` : "");
      // Meta requires a destination URL; do not publish a fabricated or non-existent listing page.
      if (!listingUrl || !vehicle.make || !vehicle.model || !vehicle.year || !vehicle.price) return [];
      const images = Array.isArray(vehicle.images) ? vehicle.images.filter((item): item is string =>
        typeof item === "string" && /^https:\/\//i.test(item)).slice(0, 10) : [];
      const title = [vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(" ");
      const mileage = Number(vehicle.mileage);
      const price = Number(vehicle.price);
      const fields = [
        xmlTag("vehicle_id", vehicle.stockNumber || document.id),
        xmlTag("vin", vehicle.vin),
        xmlTag("availability", "AVAILABLE"),
        xmlTag("make", vehicle.make),
        xmlTag("model", vehicle.model),
        xmlTag("year", vehicle.year),
        Number.isFinite(mileage) ? xmlTag("mileage", mileage) + "<mileage_unit>MI</mileage_unit>" : "",
        Number.isFinite(price) ? xmlTag("price", price.toFixed(2) + " USD") : "",
        xmlTag("state_of_vehicle", vehicle.isNew === true ? "NEW" : "USED"),
        xmlTag("body_style", metaBodyStyle(vehicle.bodyStyle)),
        xmlTag("title", title),
        xmlTag("description", vehicle.description),
        xmlTag("url", listingUrl),
        images[0] ? xmlTag("image", images[0]) : "",
        ...images.slice(1).map((image) => xmlTag("additional_image", image)),
        xmlTag("exterior_color", vehicle.exteriorColor || vehicle.color),
        xmlTag("interior_color", vehicle.interiorColor),
        xmlTag("transmission", vehicle.transmission),
        xmlTag("fuel_type", metaFuel(vehicle.fuelType)),
        xmlTag("drivetrain", metaDrivetrain(vehicle.drivetrain)),
        xmlTag("address", dealerAddress),
        xmlTag("dealer_name", dealerName),
        xmlTag("dealer_phone", dealerPhone)
      ].filter(Boolean).join("");
      return [`<listing>${fields}</listing>`];
    });
    const feedUrl = new URL(req.originalUrl, functionsBaseUrl).toString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?><listings><title>${xmlEscape(dealerName)} Vehicle Inventory</title><link rel="self" href="${xmlEscape(feedUrl)}"/>${listings.join("")}</listings>`;
    res.status(200).send(xml);
  } catch (error) {
    console.error("Meta inventory feed error", error);
    res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Feed temporarily unavailable</error>');
  }
});
