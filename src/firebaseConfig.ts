// src/firebaseConfig.ts
import { initializeApp, getApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getFunctions } from "firebase/functions";
import { initializeAppCheck, ReCaptchaV3Provider } from "firebase/app-check";

// Firebase configuration for the Savvy Dealer System project.
const firebaseConfig = {
  apiKey: "AIzaSyCC3IYSgy-sl81MlsRki_nrg0-uG_JYvpY",
  authDomain: "savvy-dealer-platform.firebaseapp.com",
  projectId: "savvy-dealer-platform",
  messagingSenderId: "184389796055",
  appId: "1:184389796055:web:c2c92e2baaacba55a2b092",
  measurementId: "G-N6LYEZWQTH"
};

// Initialize Firebase only if it hasn't been initialized.
let app;
try {
  app = initializeApp(firebaseConfig);
  console.log("Firebase initialized:", app.name);
} catch (error: unknown) {
  if (error instanceof Error && "code" in error && error.code === "app/duplicate-app") {
    console.warn("Firebase app '[DEFAULT]' already initialized, using existing instance.");
    app = getApp();
  } else {
    console.error("Firebase initialization error:", error);
    throw error;
  }
}

// Initialize services.
const appCheckSiteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY;
if (appCheckSiteKey) {
    initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(appCheckSiteKey),
        isTokenAutoRefreshEnabled: true
    });
}

const db = getFirestore(app);
const auth = getAuth(app);
const functions = getFunctions(app, "us-central1");
const functionsBaseUrl = `https://us-central1-${firebaseConfig.projectId}.cloudfunctions.net`;

export { app, db, auth, functions, functionsBaseUrl };
