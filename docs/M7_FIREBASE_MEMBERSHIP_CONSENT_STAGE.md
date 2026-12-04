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

## Shared finance proof reservation
The existing server-only `financeSlipClaims` registry is shared by legacy
revenue share, wallet and the private Hybrid payment stage. This change
extends matched merchant Delivery to the same file/bank alias namespace and
adds historical checks of merchant image claims, Delivery reference hashes
and both old wallet reference fields. Finance transactions read historical
claims before creating a payment; merchant quota reservation reads the
shared file claim before contacting the provider. Matched Delivery writes its
proof and common claims in one transaction, preserving the old primary
reference lookup; replays cannot replace the matched proof. No claim is
deleted or reassigned. The check is conservative: historical image
reservations (including unverified attempts) can block reuse; ambiguous
cases need review rather than automatic release.

Verified on the isolated Firestore emulator with concurrent contenders,
alias swaps, changed image bytes, legacy claims, cross-tenant reuse and
idempotency. Existing actual Delivery quota/callable and revenue-share
Firestore/Auth/Storage tests also pass using synthetic provider results.
These changes are staged in the branch, NOT deployed. Before production
cutover, reconcile historic payment records that predate shared claims,
verify actual collection/index coverage and coordinate all live writers.
Manual reviews, bank notifications, other payment writers and actual bank
provenance are not comprehensively reconciled by this change. No M7 invoice
issuance, credit posting, certification or hold release is authorized.
Two pre-existing static Delivery UI tests still refer to removed JSX
patterns (Cashier manual review marker and old select-based COD control).
They were not changed or treated as passing.

## Historical payment readiness audit
The new getPlatformM7PaymentHistoryAudit callable is read-only, authenticated,
active Superadmin only. It inspects one tenant in a Firestore read-only
transaction, with bounded scans (100 records per channel, 1200 own claims).
It compares known file and bank claim IDs with the global shared registry,
counts missing/conflicting claims and duplicate aliases within the sample,
and reports orphan claims relative to the sampled records. Truncation is
explicit; the scan is not chronological and is not a full historical
reconciliation. Legacy rows without original file hashes cannot independently
prove matching bytes. Missing claims are diagnostic, not proof of fraud.
Merchant PG Connect notices and cashier attestations are counted separately;
they do not establish Platform bank cash. Stripe wallet payments and M7 Stripe
TEST reservations are not M7 invoice settlements. No raw bank reference,
slip path, claim ID or other tenant identity is returned.
The Superadmin membership panel invokes the audit only on demand.
This callable cannot create or settle an invoice, apply credit, release a
hold or certify membership. The live payment writers from 601dc4b8 remain
undeployed; deploy only this audit and the corresponding Hosting assets.

## Provider-first receipt and three-obligation hold acceptance
The emulator-only journal now binds a fixture beneficiary digest to the
immutable invoice. The provider-first attempt reserves the file before
verification, checks the exact residual quote, reserves verified bank aliases
against shared and historical claims, and records the independent review
and invoice transition atomically. OCR, unverified phone notices and mismatched
provider results cannot approve payment. The manual fallback accepts only
the existing PENGUIN technical-outage policy and requires a synthetic
bank reference. This tests the workflow, NOT a real bank statement or live
Slip2Go call. All fixtures remain isolated by project, host and tenant guard.
No Cloud Function imports this journal.

The hold projection requires one explicitly approved synthetic cutoff per
invoice (monthly, yearly and delivery_daily). A pending proof preserves a
previously open hold; otherwise it is disputed, not settled. Payment resolves
only the associated obligation, and separate security/legacy holds remain
independent. The projection is advisory, not an authorization, and no real
tenant field is changed. Multiple obligation types in one fixture are
deliberately a stress test rather than a plan-change authorization.
Production still requires the trusted beneficiary and provider adapter,
production journal, verified full history, and signed activation/access
policy. The original Source's hold cutoff semantics and actual approval
rules must be independently verified before enabling access mutations.

## Normalized journal persistence
The M7 emulator workflow now uses a separate head document, one document per
invoice, one append-only document per credit event and one revision document
per changed transaction. The canonical SHA-256 state digest is insensitive
to Firestore object-field order. Existing invoice immutable fields cannot
be rewritten through the repository; credit events can only be appended.
Every mutation checks the head counts, current state, event digests and
latest revision and records the changed invoice digests, previous/current
balance and prior revision digest atomically. Replays do not append a new
revision. Tamper tests deliberately alter records in the isolated emulator
and require subsequent accounting operations to reject inconsistent data.

This removes the original single-document growth constraint, but the
repository still reads a bounded full snapshot (180 invoices / 1000 credit
events) per operation and serializes mutations through a tenant head. It
is not yet a high-volume live accounting service. Revision hashes are
integrity checks, not external signatures; the latest revision is checked,
not the entire historical chain on every operation. No migration of real
data or production deployment was performed. The only caller remains
the emulator-only journal with its project and host isolation guard.

## Native Firebase adoption preflight and legacy pricing compatibility
Read-only inspection of the actual chat-45754 database on 2026-12-03
found four non-system tenants (two active), no M7 consent requests,
a configured central receiver/PromptPay and bank_transfer collection
selection, confirmed receiver binding but zero currently connected
Platform PG Connect devices. One existing paid Delivery row did not
satisfy the strict paid-sales reader. No production documents were changed.
The production Master pricing record predates monthlySlipQuota. The existing
subscription pricing/Delivery quota contract defaults that absent field to
100; consent now uses that exact established default only when the property
is absent. Explicit malformed quota and missing monetary fields still fail
closed. Production pricing re-read yields monthly 590, annual 5900, quota 100.

The new Superadmin-only native preflight reads the current owner, consent,
Master offer, legacy obligation existence, independent hold, central receiver,
selected rail, current device binding and bounded paid-order snapshot in
one read-only Firestore transaction. It never accesses the LUKKAJA database,
never exposes beneficiary details/digest, and cannot certify bank settlement
or authorize activation. The private beneficiary snapshot digest is bound to
the canonical configured receiving account and revision, not a Slip2Go key.
A configured bank rail and paired device do not prove bank settlement.
The hypothetical start is the current Bangkok date, not an actual adoption.
No retroactive invoices are issued. The current limit is 5,000 order rows.

## Retire the legacy external slip verification rail
Owner direction: online payments use order-first QR Payment (PG Connect)
or Stripe only, matching the current LUKKAJA direction. Stop new legacy
Slip2Go/Google Vision payment verification, settings and connection tests.
The six retired callables fail closed even for cached browsers. Public
Delivery rejects new slip-first PromptPay orders; confirmed-order QR and
existing Stripe paths are retained, and original-slip uploads after QR
expiry remain unverified evidence for independent review. No change to
offline cash/COD settings. Historical financial records, claims and review
routes are retained. Stored historical quota fields remain compatible but
are no longer advertised as an active payment entitlement.

The old report slip-only submission and wallet slip-only intake are retired.
The report shows the balance and explains that M7 invoice QR/Stripe checkout
is not enabled; do not send money against the provisional report. Existing
QR/Stripe wallet components retain their independent readiness gates.
No test Stripe payment or device notice becomes real bank settlement.
No real M7 invoice, credit posting, hold release or membership certification
is enabled by retiring Slip2Go. Production payment rollout must complete
the native invoice-bound QR and Stripe settlement paths first.

## Platform PG Connect transport and LINE matching prerequisite
The old /api/companion/device/status and /api/companion/notifications
Hosting aliases target the current deployed platformConnectDeviceStatus
and platformConnectDeviceNotifications handlers. The old pilot Functions
were absent in production; aliases previously returned 404. No legacy
pilot token store is migrated or enabled.

The existing wallet notification matcher previously used the amount hold
alone. The new source-style matcher validates LINE package/source, actual
bank account suffix, current confirmed receiver revision, fresh observation
and bank time, original request time window (including SCB minute precision),
selected collection rail, active tenant, central approval and immutable
receiver snapshot. An observed LINE witness remains NOT bank signed;
paymentVerified is false. A global platform minute fingerprint is
conservatively reserved for each eligible notice, even if no request is
matched; a repeated notice from another paired device cannot credit again.
Atomic settlement creates the canonical topup record and deterministic
ledger alongside the existing wallet update and request/hold approval.
Historical notices are not backfilled or reprocessed. An actual collision
between distinct transfers in one minute must be resolved separately.

QR creation now requires the confirmed receiver and a currently unexpired
device that completed pairing, not merely an account configured. Pairing
is not proof of continuous device liveness. Status checks record lastSeen
at most once a minute; no change to the device expiry policy. Amount holds
are respected through their buffer after cancellation, expiry or approval;
read polling projects expiry without overwriting concurrent approval.
The new test exercises the real handlers with synthetic notices only in
the guarded Firestore emulator. Run shared Platform fixtures sequentially
because they use the same central receiver documents. No real payment or
M7 activation was exercised. M7 still needs a native issued-invoice
writer and cross-purpose unique candidate/claim reconciliation; Stripe
live readiness is independent.

## Native QR/Stripe invoice collection acceptance and paid-sale provenance
The new native collection contract binds a request to the immutable invoice,
its net amount after Service Credit, beneficiary revision, tenant, and exact
payment purpose. The guarded emulator journal exercises the existing global
Wallet amount-hold namespace, LINE witness fingerprint, and Stripe live-intent
claim namespace. Observed LINE notices are not bank-authenticated settlement;
only an independent synthetic statement reference completes a fixture QR
invoice. QR cancellation and expiry preserve the amount buffer and cannot
modify a replacement hold. Synthetic Stripe session/intent objects must
match live mode, invoice, account, purpose, amount, and checkout attempt.
The emulator rejects TEST, wallet-purpose, stale/duplicate or mismatched
proofs. No actual Stripe API, real QR payload, bank transfer or live invoice
was created. The Wallet matcher/creator now reject foreign-purpose holds,
and the existing actual PG Connect handler was regression-tested in the demo.
The new native invoice payment writer remains unexported and emulator-only;
production invoice collection, bank verification, refund/dispute handling
and activation are not enabled.

Superadmin native preflight additionally joins paid Delivery records to
private cashier cash receipt, PG Connect reconciliation, late-slip review,
historical provider and Stripe TEST draft records. The COD cash writer
historically uses server-generated ISO text; attribution checks the matching
private audit and exact amount rather than trusting an ISO paidAt alone.
TEST payments with a matching private test draft are reported separately,
not certified revenue. Missing, conflicting, refunded or unattributed
records need review. Counts are advisory, not certified balances or amounts
for issuance; no order or proof identifiers are returned. Up to 5,000 order
rows and 100 evidence joins; truncation is explicit. Cashier attestation is
not an independent bank signature. The existing raw paidAt audit is
intentionally retained separately; it still flags string timestamps.

## Native adoption contract and atomic candidate issuance rehearsal
The new adoption contract freezes the exact Owner-accepted Master offer,
integer-satang terms, approval-day Bangkok anchor, independent reviewer and
beneficiary digest. The demo-only adapter consumes the real consent API
data shape and re-reads the current offer, owner, legacy obligations, independent
holds, expiry, receiving account and order evidence inside its approval
transaction. Duplicate requests replay the same immutable contract. It
updates only the fixture consent and adoption records, never tenant access,
activation dates, subscription or legacy billing configuration.

After adoption, the demo journal can issue a candidate by reading the
frozen contract, approved consent, paid-sale evidence and journal in one
Firestore transaction. A changed Master price does not reprice the signed
contract. Only attributed cash or merchant-attested bank records contribute
to the provisional goods total; Stripe TEST is excluded and unresolved
records block candidate creation. This is not independent bank or closed
sales certification. The existing diagnostic raw timestamp audit is
conservative and can still require review even when an ISO cash timestamp
has a matching audit. The source reader remains bounded, and no fixture
approval or candidate is usable in Production.

Production Superadmin preflight reports the same prerequisite blocker codes
and an explicit disabled operational activation gate. The actual approval
callable remains fail-closed. Before any real adoption, the production
financial writer, full correction/refund handling, scheduler cutover from
legacy billing, hold enforcement and independent settlement must be
completed. No real shop was approved, billed, reactivated or certified.

## Independently signed hold deadlines and persisted reconciliation
Ported the deadline approval and operational hold projection semantics from
LUKKAJA m7_operational_hold_approval.go at 6d4ac1f. The HMAC binds tenant,
invoice key, immutable invoice digest, kind, due date, cutoff and reviewer.
New discretionary deadlines are bounded by today and +30 days; fixed
Delivery deadlines cannot be changed. The isolated emulator adapter checks
a real fixture Superadmin profile, verifies signatures before projecting
holds, persists one hold per invoice, and appends revision events on
financial state changes. Missing approvals cannot authorize release.
Pending payment remains unpaid at the approved 00:20 Bangkok cutoff.
Payment resolves its own obligation only; independent suspension flags
still block the advisory release projection. Replays do not duplicate events.
The signing key is generated for the test, not a Production key. No
Production endpoint, scheduler or tenant access write is exposed. The
correctionPending branch is a pure policy test, not yet an integrated
refund/chargeback ledger; full access/expiry verification and legacy
scheduler cutover remain incomplete. Existing revenue-share scheduler
is unchanged. Regression test fixtures use distinct payment amounts
because the shared amount-hold namespace correctly rejects collisions.

## Daily cycle orchestration rehearsal
Based on source m7_local_daily_cycle_automation.go and
platform_m7_operational_issuance.go at 6d4ac1f. The private demo-only
orchestrator evaluates Bangkok 00:00/00:20, reads the approved frozen
agreement and paid-sale evidence in the issuance transaction, and requires
an explicit fixture cutover record with the adoption/contract digest and
legacy scheduler exclusion assertion. The same fixture authorization is
rechecked inside issuance and scheduled hold transactions. This is an
asserted fixture ownership gate, NOT an implemented production legacy
scheduler exclusion. No Cloud Scheduler job or tenant-access writer exists.

Each daily issuance pass compares all existing daily invoices against
recomputed closed-day candidates. A removed or changed candidate blocks
new issuance rather than rewriting an immutable invoice. New invoices are
atomic per tenant; concurrent retry preserves invoice keys and credit
events. The current/previous paid monthly prepayment is reclassified
before new Delivery invoice offsets when closed goods exceed the cap.
The conversion uses the prefix ending at the first threshold crossing.
Unpaid or partially paid monthly waiver requires separate review and
blocks the pass; the Go automatic unpaid waiver and refund/correction
workflow are not implemented here. Later yearly renewals also require
review; first-year issuance only is automated in this rehearsal.

After 00:20 the demo scheduler approves eligible outstanding invoice
deadlines and reconciles signed holds; before then it does not approve new
holds. The receipt per run is diagnostic and never skips retry. Issuance
and hold processing are separate transactions, not one atomic scheduler
run; failures remain blocked. Missing approval on even a settled invoice
is conservatively flagged by the current reconciliation adapter, requiring
future refinement before real access changes. Existing limits (35 daily
candidates, 100 hold approvals per pass, journal/source bounds) remain.
No live invoice, bank transfer, Stripe API, tenant access, or legacy
scheduler was changed. The 33-test sequential demo suite verifies
trial, concurrent retries, clock boundary, paid monthly credit conversion,
closed-day share, immutable correction detection and unchanged tenant.

## Atomic delivery receipt evidence and legacy cutover fence
Cashier COD cash receipt, cashier PG Connect reconciliation and late QR
approval now prepare one immutable server-only Delivery receipt document
in the same transaction as the original receipt audit and order status.
The evidence freezes total, shipping, subtotal, goods and refund fields
at receipt time, with actor/audit linkage and server commit timestamp.
It deliberately does not claim bank authentication. Malformed financial
amounts are flagged for review, not replaced by an invented amount.
The independent receipt scan detects missing, cancelled, refunded or
changed orders even when they disappear from the current paid-order
query. Demo candidate generation fails closed on discrepancies.
Superadmin preflight displays counts only. Historical receipts are not
backfilled or asserted to be certified. The scanner is bounded to 5,000
orders and receipts and does not authorize correction or refund payments.

The legacy Revenue Share reconcile/approval/deletion writer and legacy
Subscription command/expiry scheduler consult a server-only cutover fence.
A missing control with no native markers retains legacy behavior. Partial
or malformed native markers/control block the old writer; a consistent
native control also blocks it. Revenue-share access mirroring rechecks
fence, independent holds and slug ownership inside a transaction.
No production control record or migration marker is created by this work.
The existing legacy read views are not switched to native M7 yet; all
other legacy writers still require a cutover inventory before activation.

34 sequential demo regression tests passed, plus the actual late QR
approval/rejection and signed client Firestore Rules suite. The actual COD
cash receipt callable was exercised on Firestore Emulator; PG Connect
receipt capture is integrated in code but the existing pilot gate prevents
that live writer being exercised end-to-end in the demo. Production receipt
writers and legacy scheduler updates are intentionally not deployed:
readback of the current deployed Rules returned HTTP 403, and two existing
bank callables have deployment-specific environment configuration that
must be preserved. Explicit deny rules are staged, not applied blindly.
The read-only preflight/Hosting can be released independently. No live
invoice, credit, refund, tenant access or membership certification is
authorized by these changes.

## Direct membership assignment (2026-12-04, supersedes consent UI)
Owner requests and Superadmin membership approval are retired per owner
instruction. Existing consent records are retained as historical evidence,
not as activation authority. Both mutation callables reject with
MEMBERSHIP_APPROVAL_RETIRED. The member card reads the existing tenant
planCode and subscriptionPricingSnapshot, and the blue badge denotes
configured package data only, not paid/verified financial status.
All four existing Production tenants received missing pricing snapshots
from the current Master (590 monthly, 5900 yearly, 10000 threshold, 5%);
their existing plan, date anchors, expiry, access and invoice data were
unchanged. tools/backfill-membership-pricing.mjs is dry-run by default,
only fills absent snapshots and never overwrites existing terms.
Public signup already saves a pricing snapshot. Superadmin provisioning
and activating a pristine placeholder now save it during their existing
finalize transaction, without creating a separate approval step. Attaching
an Owner to an already activated historical tenant preserves its original
billing fields. The report card prefers authenticated current Master
prices and cycle-effective Delivery threshold/rate from the existing
revenue-share access API; stored snapshot remains historical metadata
and fallback display, not a new charge engine. No change to the existing
central Delivery computation, legacy scheduler or any issued invoice.
The M7 production invoice/Service Credit/settlement gates are still closed.
