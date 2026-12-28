# Savvy Dealer System — Netlify and Cloudflare R2 setup

## Netlify

The site builds with `npm run build` and publishes `dist/`. The redirects in `netlify.toml` route the two notification endpoints to Netlify Functions and route browser paths to the React application.

No provider credentials are required by the static Netlify build. Customer and manager notifications run through Firebase Functions so each request is routed to the correct dealership.

Set these Firebase Functions environment variables before enabling notifications:

- `TELNYX_API_KEY`
- `TELNYX_FROM_NUMBER` (E.164 format)
- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL` (an authorized Resend sender)
- `APP_BASE_URL` (the deployed Netlify application URL)
- R2 variables listed below

The dealership's manager phone and owner email are saved with its registration. Contact and financing notifications are routed to those dealership-specific destinations. Financing SMS/email alerts intentionally contain no sensitive applicant identity or financial details. Customer SMS is sent only when the customer explicitly selects text or checks the financing text-consent box.

## Cloudflare R2

The application requests a short-lived upload URL from the authenticated Firebase callable function. The function checks the user's active dealership membership and inventory role, limits images to 10 MB, and returns a presigned R2 PUT URL. The browser uploads directly to R2; only the resulting public image URL is stored in the vehicle record.

Set these Firebase Functions environment variables (server-side only). Telnyx is used by the Firebase review-link and manager-alert functions; the same Telnyx values are also used by the Netlify notification functions.

- `R2_ACCOUNT_ID`: Cloudflare account ID
- `R2_BUCKET_NAME`: the existing bucket used for vehicle images
- `R2_ACCESS_KEY_ID`: an R2 API token access key with object write permission for that bucket
- `R2_SECRET_ACCESS_KEY`: the matching secret
- `R2_PUBLIC_BASE_URL`: the public base URL or custom domain mapped to the bucket, without a trailing slash
- `APP_BASE_URL`: the deployed Netlify application URL, without a trailing slash
- `TELNYX_API_KEY`: Telnyx API key for review and manager-alert SMS
- `TELNYX_FROM_NUMBER`: authorized Telnyx sender in E.164 format
- `MANAGER_PHONE`: optional fallback manager number; each dealership should have its own manager phone saved at onboarding
- `TEST_PHONE`: optional test destination used only by the protected test workflow

Use a bucket-scoped token with only the object permissions required. Never expose R2 credentials in frontend variables or commit them to Git.

### Bucket CORS

Add a CORS policy to the bucket. Replace the example origin with the actual production Netlify/custom domain and add the deploy-preview origin only if browser uploads are intentionally tested from previews.

```json
[
  {
    "AllowedOrigins": [
      "https://savvy-dealer-system.netlify.app"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

If the bucket is not publicly readable through a custom domain or R2 public URL, the returned image URLs will not display. Configure the bucket's public domain deliberately; do not expose the bucket's S3 API endpoint as an image URL.

## Existing images

Previously uploaded Firebase Storage images remain referenced by their existing download URLs. New uploads use R2. Do not delete the legacy Firebase Storage bucket until existing vehicle images have been migrated and verified.

## Credential hygiene

Local `.env` files are ignored by Git. The repository previously contained old ClickSend environment files; deleting them from the active branch does not erase earlier Git history. Rotate those old credentials and review repository history/access before production launch.

## Public inventory access

Raw inventory documents are now readable only by active dealership members. Public inventory, vehicle-detail, and financing pages use the Firebase Functions `getPublicInventory` and `getPublicVehicle` endpoints instead. Those endpoints return an explicit display-field allowlist and exclude internal dealership fields. Do not restore public Firestore read access to the raw inventory collection.
