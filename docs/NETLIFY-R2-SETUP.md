# Savvy Dealer System — Netlify and Cloudflare R2 setup

## Netlify

The production site is `https://savvy-dealer-platform.netlify.app`. It builds with `npm run build` and publishes `dist/`. `netlify.toml` configures the SPA fallback for browser routes. One shared site build can serve multiple dealerships: public pages resolve the requesting custom domain to a dealership. Do not create a separate site build for every dealer.

Configure each dealership's HTTPS domain in the dealership dashboard and point its DNS to the shared Netlify site. `VITE_DEFAULT_DEALER_ID` is only an optional local-development/Netlify-preview fallback. Set `VITE_FIREBASE_APPCHECK_SITE_KEY` as the public reCAPTCHA v3 site key. Do not put server secrets in `VITE_` variables.

## Firebase Functions configuration

The application targets Firebase project `savvy-dealer-platform`; the checked-in `.firebaserc` and deployment script use that project. Do not point the Savvy client or Functions at the CeCe project.

Customer and manager notifications run through Firebase Functions so each request is routed to the correct dealership. The dealership manager phone and owner email are stored during registration.

Set these server-side Firebase Functions environment variables:

- `TELNYX_API_KEY`
- `TELNYX_FROM_NUMBER` (E.164 format)
- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL` (an authorized Resend sender)
- `APP_BASE_URL` (the deployed Netlify application URL, without a trailing slash)
- R2 variables listed below

Contact notifications go to the dealership manager. Customer SMS is sent only when the customer explicitly selects text as the preferred contact method. Financing SMS is sent only when the applicant checks the text-consent box. Financing email/SMS alerts intentionally contain no sensitive applicant identity or financial details.

### Public financing submissions

Financing applications are submitted through the `submitCreditApplication` callable function. It requires Firebase App Check, applies a per-dealership/IP rate limit, validates the submitted fields, and saves through the Admin SDK. Direct client writes to `creditApplications` are denied. Register each public site with Firebase App Check using reCAPTCHA v3, then set the resulting public site key as `VITE_FIREBASE_APPCHECK_SITE_KEY` in the site build environment. Do not enable production financing submissions until this key and the App Check enforcement are verified together.

Contact submissions also use an App Check-protected server callable with per-dealership rate limits. Customer SMS is only sent when the customer selects text and checks the explicit consent box.

Only dealership owners and admins can read financing applications. The form still handles sensitive identity and banking data, so before onboarding real applicants, choose a lender-hosted intake or complete a privacy/security review covering access, retention, incident response, and applicable legal obligations.

### Existing CeCe data migration

The app now stores inventory and sales under `dealers/{dealerId}`. The one-time migration script copies legacy top-level `vehicles` and `sold_vehicles` records to the selected dealership while preserving document IDs and source data. It is dry-run by default and never deletes the legacy source.

1. Back up both projects and confirm the source Firebase project ID and target dealership ID. The source repository contains conflicting Firebase project IDs; do not infer the source project from this example.
2. Provide Google Application Default Credentials with read-only access to the confirmed source and write access to the target. Keep credentials outside the repository.
3. From `functions`, run `npm run migrate:legacy-data -- --source-project <confirmed-source-project-id> --target-project savvy-dealer-platform --dealer-id <dealer-id>` and review the dry-run counts.
4. Apply only after confirming the source, target, dealership, and backup: append `--apply` to the same command.
5. This document migration preserves image URL strings; it does not copy image bytes to R2. Keep the legacy image source available until images have been separately migrated and verified.
6. Verify inventory, sales, images, and feedback records in the dashboard before considering any cleanup of legacy data.

## Cloudflare R2

The application requests a short-lived upload URL from the authenticated Firebase callable function. The function checks the user's active dealership membership and inventory role, limits images to 10 MB, and returns a presigned R2 PUT URL. The browser uploads directly to R2; only the resulting public image URL is stored in the vehicle record.

Set these additional Firebase Functions environment variables (server-side only):

- `R2_ACCOUNT_ID`: Cloudflare account ID
- `R2_BUCKET_NAME`: the existing bucket used for vehicle images
- `R2_ACCESS_KEY_ID`: an R2 API token access key with object write permission for that bucket
- `R2_SECRET_ACCESS_KEY`: the matching secret
- `R2_PUBLIC_BASE_URL`: the public base URL or custom domain mapped to the bucket, without a trailing slash

Use a bucket-scoped token with only the object permissions required. Never expose R2 credentials in frontend variables or commit them to Git.

### Bucket CORS

Add a CORS policy to the bucket. Replace the example origin with the actual production Netlify/custom domain and add a deploy-preview origin only if browser uploads are intentionally tested from previews.

```json
[
  {
    "AllowedOrigins": [
      "https://savvy-dealer-platform.netlify.app"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

If the bucket is not publicly readable through a custom domain or R2 public URL, the returned image URLs will not display. Configure the bucket's public domain deliberately; do not expose the bucket's S3 API endpoint as an image URL.

## Public inventory access

Raw inventory documents are readable only by active dealership members. Public inventory, vehicle-detail, and financing pages use the Firebase Functions `getPublicInventory` and `getPublicVehicle` endpoints instead. Those endpoints return an explicit display-field allowlist and exclude internal dealership fields. Do not restore public Firestore read access to the raw inventory collection.

## Existing images

Previously uploaded Firebase Storage images remain referenced by their existing download URLs. New uploads use R2. Do not delete the legacy Firebase Storage bucket until existing vehicle images have been migrated and verified.

## Credential hygiene

Local `.env` files are ignored by Git. Previously committed notification credentials may remain in Git history after their files are deleted. Revoke any historical credentials and review repository history/access before production launch.
