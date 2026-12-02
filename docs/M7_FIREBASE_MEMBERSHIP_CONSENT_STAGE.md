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

## M7 calculation groundwork
The independent pure module `m7-billing-candidates.js` ports the Source
anniversary trial/paid-term windows, current monthly prepayment candidate
(no automatic historical monthly catch-up), annual membership unaffected by
Delivery threshold, integer-satang closed-day excess, stable business key,
changed source digest for corrections, and Bangkok 00:20 hold-window timing.
It takes internal daily merchandise totals only; it is not a trusted source
reader. It has no issuance, payment, credit or access authority. A pending
request's review shows a hypothetical schedule using the server's Bangkok
date, not the request timestamp or original activation. No adoption is
created. Future threshold changes, full sales coverage, immutable journal,
credit conversion/application, bank verification and hold enforcement need
their own integration/reconciliation before activation. The legacy Hybrid
calculator and scheduler are unchanged.

## Transactional accounting acceptance (emulator only)
The private `m7-finance-emulator-journal.js` adapter exercises atomic invoice
creation, immutable draft digests, global synthetic receipt uniqueness,
monthly payment conversion, daily and monthly credit offsets and reversal,
annual-fee exclusion and advisory hold timing on an actual Firestore emulator.
It requires project `demo-penguin-m7-journal`, host `127.0.0.1:8187` and
fixture-prefixed tenants. It is NOT exported by the Cloud Functions bootstrap.
It only writes to emulator fixture collections. The single-document journal is
bounded and intended for acceptance tests, not a scalable live accounting schema.
Synthetic receipt claims and fixture price inputs are not real bank evidence.
A change to the immutable draft blocks replay and requires correction review.

`m7-paid-delivery-audit.js` adds a private bounded, read-only Admin SDK
transaction over tenant orders. It detects missing/invalid paid timestamps or
amounts rather than silently excluding those rows via a paidAt-only query.
It excludes non-Delivery, unpaid, canceled/refunded, pre-adoption and future
orders, uses merchandise net of delivery and refunds, and produces a digest
of the closed-day source without exposing order identifiers. It fails closed
above 5000 rows; it is not yet a production-wide sales reader or attestation.
Existing order documents can be changed by authorized clients, and a digest
of a read snapshot is not independent bank or sales certification.

Reproduce on Mac with Java 21:
```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export PATH="$JAVA_HOME/bin:$PATH"
firebase emulators:exec --only firestore --project demo-penguin-m7-journal \
  --config firebase.m7-journal-emulator.json \
  'node --test tests/react-parity/m7-finance-emulator-journal.spec.mjs tests/react-parity/m7-billing-candidates.spec.mjs tests/react-parity/m7-membership-consent.spec.mjs tests/react-parity/p1-m7-operational-credit-parity.spec.mjs tests/react-parity/hybrid-invoice-ledger.spec.mjs tests/react-parity/hybrid-invoice-payment-service.spec.mjs'
```

Remaining live blockers: independent paid-order provenance and complete
history, frozen approved terms and beneficiary, shared atomic real receipt
deduplication across existing payment writers, a scalable immutable production
journal and correction workflow, verified credit provenance, signed hold
enforcement/recovery and final activation review. No production deployment
is required for these private test-only additions.
