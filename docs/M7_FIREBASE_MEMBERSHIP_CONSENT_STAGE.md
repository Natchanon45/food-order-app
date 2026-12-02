# M7 membership consent stage (PENGUIN)
Source: cosmatch/lukkhaja 6d4ac1f, M7_OWNER_ACCEPTANCE_IMPLEMENTATION_20261109 and m7_policy_acceptance_review.go.

This is a consent-only stage. It is deliberately not an operational M7 adoption,
a payment, a certified source enrollment or a migration of financial records.
Only an authenticated current Owner may accept a current server-generated offer.
A transaction stores an immutable offer digest and a pending request with the
actor and server timestamp; repeated submissions of the same pending offer
return the original request. An independent Superadmin can read and reject it
with a review note. No client may provide a price or select another tenant for
a merchant call. Consent lives under m7MembershipConsent/{tenantId}/requests.
No Firestore client rule grants access to that collection; only Callables use
the Admin SDK. No tenant, original signup, invoice, balance or hold is changed.
Approval is intentionally fail-closed until independent Invoice, Service Credit,
hold enforcement and non-retroactive activation readiness have been implemented
and verified. Do not replace sourceCertified=false with a UI flag.

Four callable exports are in functions/index.js. When deploying only these
functions, the unrelated Stripe test key may block Firebase's full source
discovery. An isolated staging package may contain only the exports from
m7-membership-acceptance.js and its direct/transitive dependencies
(managed-email-callable, subscription-pricing-core, delivery-threshold-schedule,
billing-anniversary), with Firebase Admin initialized once. Use explicit
--only function names; do not deploy or delete other functions. Do not set
dummy secrets. Run m7-membership-consent.spec.mjs and the revenue-share browser
layout test before deployment.
