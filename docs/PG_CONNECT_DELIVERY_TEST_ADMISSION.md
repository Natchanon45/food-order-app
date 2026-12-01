# PG Connect tenant-scoped Delivery QR admission

The shared Android tenant notification route now attempts the LUKKAJA-style
operational kitchen admission inside the same Firestore transaction as notice
ingest. Financial verification remains false. Central wallet notifications and
legacy companion UAT switches are unchanged.

The rollout is explicitly limited to the test store. Set
`PENGUIN_PG_CONNECT_TEST_PROJECT_ID` to the Firebase project ID and
`PENGUIN_PG_CONNECT_TEST_TENANT_ID` to the actual tenant ID for the designated
test store (resolve tenantSlugs/saas-test-shop in the target project).
Configure these only for the designated test deployment, never blanket-enable
production tenants. Both platformConnectDeviceNotifications and
getPlatformConnectPairing must receive the same settings.

The owner/admin must confirm the current saved receiving bank account after
any receiver revision change. A new order must be created after confirmation.
For partial LINE notices the original five-minute window must still be active;
old observations are not replayed and cannot mark payment Paid. Duplicate,
ambiguous, stale, wrong-bank and wrong-account observations remain unverified.
