# CeCe Drive Hub feature parity

This checklist is based on a read-only audit of `BIZNESSSAVVY/cece-drive-hub` `main` at `475eee18370cc61517ab1cef1b3fa46d8b578eaf`. The source repository and its Firebase project were not modified. "Implemented" means the workflow exists in the Savvy code and passes the available compile checks; it does not mean a live provider or production workflow was exercised.

| CeCe area | Audited behavior | Savvy counterpart | Status |
|---|---|---|---|
| Public storefront | Home, inventory, vehicle details, about, contact, financing, not-found routes; navigation, footer, chatbot, vehicle cards | Existing pages and shared components remain, with runtime dealership branding and host resolution | Implemented; live domain routing not verified |
| Admin access | Email/password sign-in and protected admin dashboard | Firebase Auth, dealer registration, membership lookup/switcher, role-gated dashboard, invitations and acceptance | Implemented; live sign-in/invitation not verified |
| Inventory | Browse/search/filter, create/edit/delete, stock numbers, vehicle status | Dealer-scoped `inventory` collection and authorized Functions for mutations | Implemented; live tenant tests not run |
| VIN | Camera scanning with native `BarcodeDetector` and ZXing fallback; NHTSA decode | Existing scanner retained; VIN decode moved to a server callable and duplicate VIN checks are dealer-scoped | Implemented; camera/NHTSA live checks not run |
| Images | Multiple uploads and removal from a vehicle | R2 presigned upload plus scoped R2 object deletion; legacy non-R2 URLs can be removed from a vehicle record | Implemented; R2 credentials, CORS, display and deletion not live-tested |
| Sales | Mark vehicle sold and retain customer/vehicle sale details | Atomic dealer-scoped sale callable and sold-vehicle history | Implemented; live sale not tested |
| Customer interactions | Customer grouping/history, search/filter, sales and feedback summaries, print and email actions | Dealer-scoped dashboard with manager-only financing access and secure feedback-link controls | Implemented; live workflows not tested |
| Financing | Public application fields, co-buyer, vehicle selection and acknowledgement | App Check-protected callable, server validation, dealer-scoped storage and privacy-limited notifications | Code present; **production launch gated** because sensitive identity/banking fields remain in Firestore |
| Contact | Contact and visit-scheduling form, preferred contact, customer and manager notifications | App Check-protected callable, saved dealer-scoped request, explicit SMS consent, Resend/Telnyx notifications | Implemented; provider delivery not live-tested |
| Notifications | ClickSend outbound SMS and email for contact and financing | Server-side Resend email and Telnyx SMS, with saved submissions retained on delivery failure | Replaced in active code; live delivery not tested |
| Reviews | Feedback collection and customer review requests | Single-use expiring feedback links, rate limits, customer feedback and dealer-specific Meta/Google review links | Implemented; SMS and customer flow not live-tested |
| Vehicle feed | Public Facebook inventory XML feed | Dealer-specific token-protected Meta catalog XML feed | Implemented; Meta catalog acceptance not tested |
| Tenant security | Source used shared top-level collections and had no Firestore rules file | Dealer-nested records, membership/role checks in Functions, restrictive Firestore rules and public field allowlists | Code implemented; cross-tenant emulator/live test still required |

## Deployment and migration gates

- The Savvy Firebase target is now `savvy-dealer-platform`; its registered web app and Firestore database were confirmed through Firebase CLI metadata. The deployed Functions and rules were not inspected or changed.
- The requested Netlify URL responds, but Netlify CLI is not installed and production settings/deployment were not available to verify.
- The source repo's `.firebaserc` says `cece-auto`, while its frontend config says `ceceauto-86008`. The current Firebase account lists `cece-auto` but shows no registered web apps there and does not list `ceceauto-86008`. Do not run a source-data migration until the actual source project is confirmed.
- The migration script is dry-run-first and now requires separate explicit source and target projects. It copies Firestore documents only; source image URLs are not automatically copied into R2. Keep the original bucket intact until images are migrated and verified.
- The source repository contains tracked `.env` and `.env.txt` files. Their contents were deliberately not read or copied. Review and rotate any credentials they contain.
- In the audited source code, no inbound SMS workflow was found; the existing ClickSend integrations were outbound contact and financing notifications.
- The internal mock-upload/seed helpers that wrote directly to unscoped top-level collections were removed because they bypassed the tenant model and current server-only write rules. They were not customer-facing workflows.
