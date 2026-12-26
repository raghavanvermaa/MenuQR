# MenuQR launch readiness

This is a targeted continuation of the existing Vite / React / Firebase / Express app, not a replacement.

## Security changes in this branch

- Public category and dish reads now depend on both the child publication flag and the parent restaurant's current published/non-suspended state. Owner/admin preview behavior is preserved.
- Verified owner Premium User ID redemption requires the pass and restaurant to transition together, with the same owner, restaurant and pass binding. The existing client write batch is retained.
- This is intentionally a rules-and-client change; it does not modify billing providers or existing plan prices.

## Run locally

Install the existing project dependencies using its lockfile-compatible package manager. With the Firebase CLI, a compatible Java runtime, and the local Firestore emulator installed, run from the repository root:

```sh
firebase emulators:exec --only firestore --project demo-menuqr "npm run test:rules"
npm run lint
npm run build
```

The integration suite requires a loopback FIRESTORE_EMULATOR_HOST and writes only to the demo-menuqr emulator project. It covers unpublished/published/suspended parent visibility with get/list, owner preview, standalone redemption, mismatched targets, unverified owners, a valid atomic upgrade, and reuse rejection. The pre-existing firestore.rules.test.ts is a specification, not an executable suite.

Before production: run all tests, confirm existing owner and public menu flows with staging data, then deploy the rules to the actual configured Firestore database alongside the updated client. Keep the current deployed rules accessible for rollback. Do not deploy the demo emulator configuration as production settings without checking the named database.

## Remaining launch work (not delivered in this branch)

- Decide the no-permanent-free-plan policy, trial duration, expired-menu behavior, migration of incumbent free accounts, and paid entitlement enforcement.
- Integrate real provider checkout and verified, idempotent webhooks before self-service subscriptions. Current paid activation is manual.
- Review subscription expiry and revocation enforcement server-side, dish-counter integrity, slug uniqueness, public restaurant data exposure, and analytics write abuse.
- Move local upload storage to durable object storage; add retention, image limits and quota controls.
- Run a full cross-tenant rules test matrix and production build, then test onboarding, editing, QR scanning and mobile menus with pilot restaurants.

No production deployment or payment activation is performed by this branch.
