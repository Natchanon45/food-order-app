# Staff UI source-parity audit

- Source: `cosmatch/lukkhaja` / `feature/react-golang-vite-tailwind-axios` / `6d4ac1f0044a5106c2d063a1b69534f3a371683f`
- Target: `Natchanon45/food-order-app` / `feature/react-firebase-port`
- Before: `1cd549aebefec482e5d9b09ef657eff6eb2d640a`; after: audited target working tree (committed with this report).
- Scope: restaurant admin, superadmin, cashier, kitchen, related reports and queue/customer-display screens. No other retail POS pages or storefront checkout pages.
- Source route aliases `/admin` and `/admin/store-settings` both render AdminPage; dormant AdminStoreMasterPage.jsx is not a missing active page.
- Counts are physical file lines, not rendered-screen equivalence. Different server transport, guard logic and source-only provider features remain explicit differences. CSS inventory is selected Source page/shared wrappers and their recursively resolved imports, not a claim about browser cascade.

## 1. Active JSX pages

| Group | Source page | Source lines | Before lines | After lines | Delta vs source |
|---|---|---:|---:|---:|---:|
| Admin / Superadmin | AdminPage.jsx | 2428 | 2385 | 2423 | -5 |
| Admin / Superadmin | AdminQrPage.jsx | 180 | 175 | 176 | -4 |
| Admin / Superadmin | AdminSalesReportPage.jsx | 579 | 627 | 627 | +48 |
| Admin / Superadmin | AdminTenantsPage.jsx | 2286 | 2025 | 2025 | -261 |
| Admin / Superadmin | AdminUsersPage.jsx | 435 | 617 | 617 | +182 |
| Admin / Superadmin | PlatformPage.jsx | 802 | 909 | 909 | +107 |
| Admin / Superadmin | PlatformContactPage.jsx | 664 | 697 | 697 | +33 |
| Admin / Superadmin | PlatformOwnersPage.jsx | 371 | 523 | 523 | +152 |
| Admin / Superadmin | PlatformPricingPage.jsx | 454 | 457 | 457 | +3 |
| Admin / Superadmin | RevenueShareReportPage.jsx | 927 | 867 | 867 | -60 |
| Admin / Superadmin | HybridBillingReportPage.jsx | 335 | 338 | 338 | +3 |
| Admin / Superadmin | HybridBillingReviewPage.jsx | 561 | 586 | 586 | +25 |
| Admin / Superadmin | SaasSetupPage.jsx | 152 | 153 | 153 | +1 |
| Cashier | CashierPage.jsx | 1635 | 1567 | 1561 | -74 |
| Cashier | CashierReceiptPage.jsx | 403 | 396 | 396 | -7 |
| Cashier | CashierTableQrPage.jsx | 624 | 580 | 581 | -43 |
| Cashier | QuickOrderPage.jsx | 1269 | 1145 | 1145 | -124 |
| Cashier | WaitingQueuePage.jsx | 719 | 703 | 703 | -16 |
| Cashier | WaitingQueueCustomerPage.jsx | 288 | 288 | 288 | +0 |
| Cashier | WaitingQueueDisplayPage.jsx | 131 | 129 | 129 | -2 |
| Cashier | PosCustomerDisplayPage.jsx | 223 | 191 | 191 | -32 |
| Kitchen | KitchenPage.jsx | 683 | 683 | 692 | +9 |
| **Total** | **22 files** | **16149** | **16041** | **16084** | **-65** |

Active target page files: 22/22. Source component dependency modules: 56. Target component dependency modules: before 56, after 56.

## 2. Source component dependency modules

Both JSX and imported JS/MJS support modules under components/ are included. Target-only Firebase components are not counted as missing Source components.

| Source component | Source lines | Before lines | After lines | Status | Active in Target dependency graph |
|---|---:|---:|---:|---|---|
| components/AdminCollapsibleCard.jsx | 66 | 65 | 66 | Exact | yes |
| components/AdminDeliveryQr.jsx | 176 | 179 | 179 | Different | yes |
| components/AdminMobileEntityList.jsx | 91 | 91 | 91 | Exact | yes |
| components/AdminSettingsGroup.jsx | 40 | 0 | 0 | Unmapped / absent | no |
| components/BankalertStripeHistory.jsx | 68 | 92 | 92 | Different | yes |
| components/BankalertStripePlatformSettings.jsx | 201 | 115 | 115 | Different | yes |
| components/BankalertStripeWalletTopup.jsx | 349 | 111 | 111 | Different | yes |
| components/CashierOrderNotifier.jsx | 369 | 369 | 369 | Different | yes |
| components/DeliveryHoursEditor.jsx | 106 | 106 | 106 | Exact | yes |
| components/DeliveryOrderHeading.jsx | 54 | 54 | 54 | Different | yes |
| components/DynamicField.jsx | 70 | 71 | 71 | Different | yes |
| components/FormValidationUi.jsx | 265 | 265 | 265 | Exact | yes |
| components/HybridReviewDecisionPanel.jsx | 100 | 100 | 100 | Different | yes |
| components/HybridTenantProofPanel.jsx | 238 | 191 | 191 | Different | yes |
| components/LKShopPairingPanel.jsx | 249 | 310 | 310 | Different | yes |
| components/LalamoveCODReconciliationPanel.jsx | 44 | 0 | 0 | Unmapped / absent | no |
| components/LaravelPlatformBrandingRuntime.js | 67 | 0 | 0 | Unmapped / absent | no |
| components/LocaleSwitcher.jsx | 55 | 55 | 55 | Exact | yes |
| components/M7CorrectionPanel.jsx | 132 | 0 | 0 | Unmapped / absent | no |
| components/M7FinancePolicyPanel.jsx | 246 | 0 | 0 | Unmapped / absent | no |
| components/M7IssuedInvoiceList.jsx | 738 | 0 | 0 | Unmapped / absent | no |
| components/M7MerchantServicePaymentHistory.jsx | 71 | 0 | 0 | Unmapped / absent | no |
| components/M7OperationalOutageReviewItem.jsx | 53 | 0 | 0 | Unmapped / absent | no |
| components/M7PlatformPaymentHistory.jsx | 145 | 0 | 0 | Unmapped / absent | no |
| components/M7PolicyAcceptancePanels.jsx | 241 | 0 | 0 | Unmapped / absent | no |
| components/M7StripeInvoicePayment.jsx | 190 | 0 | 0 | Unmapped / absent | no |
| components/M7StripeSandboxTestPanel.jsx | 106 | 0 | 0 | Unmapped / absent | no |
| components/M7TenantExtendedReview.jsx | 77 | 0 | 0 | Unmapped / absent | no |
| components/M7TenantLegacyEnrollmentReview.jsx | 180 | 0 | 0 | Unmapped / absent | no |
| components/M7TenantOperationalIssuance.jsx | 127 | 0 | 0 | Unmapped / absent | no |
| components/M7TenantSourceEvidence.jsx | 245 | 0 | 0 | Unmapped / absent | no |
| components/M7TenantSuspensionGate.jsx | 254 | 0 | 0 | Unmapped / absent | no |
| components/MerchantServiceTerms.jsx | 72 | 75 | 75 | Different | yes |
| components/OrderRevisionDisplay.jsx | 53 | 53 | 53 | Different | yes |
| components/PageReadyOverlay.jsx | 75 | 75 | 75 | Exact | yes |
| components/ParityFooter.jsx | 26 | 25 | 25 | Different | yes |
| components/PaymentCompanionObserverCard.jsx | 309 | 169 | 169 | Different | yes |
| components/PaymentCompanionPairingCard.jsx | 341 | 205 | 205 | Different | yes |
| components/PlatformCardAccordionHeader.jsx | 40 | 40 | 40 | Different | yes |
| components/PlatformCollectionPreferences.jsx | 158 | 163 | 163 | Different | yes |
| components/PlatformCompanionPairing.jsx | 146 | 363 | 363 | Different | yes |
| components/PlatformLineWalletTopup.jsx | 281 | 208 | 208 | Different | yes |
| components/PlatformReceiverBankSelect.jsx | 157 | 157 | 157 | Exact | yes |
| components/SalesReportReadFailure.jsx | 14 | 14 | 14 | Different | yes |
| components/StoreBrandingEditor.jsx | 138 | 140 | 140 | Different | yes |
| components/StoreHeroBranding.jsx | 30 | 28 | 28 | Different | yes |
| components/StripeConnectDeliveryCard.jsx | 232 | 0 | 0 | Unmapped / absent | no |
| components/SuperAdminNotificationBell.jsx | 377 | 399 | 399 | Different | yes |
| components/TelegramOrderFocus.jsx | 36 | 36 | 36 | Different | yes |
| components/TelegramSettingsPanel.jsx | 246 | 312 | 312 | Different | yes |
| components/TenantControlPanel.jsx | 611 | 621 | 621 | Different | yes |
| components/ThaiPaymentQR.jsx | 142 | 143 | 143 | Different | yes |
| components/UserMenu.jsx | 266 | 264 | 264 | Different | yes |
| components/orderAlertAudio.js | 198 | 267 | 267 | Different | yes |
| components/orderAlertEligibility.js | 10 | 10 | 10 | Exact | yes |
| components/sweetDialog.js | 139 | 139 | 139 | Exact | yes |

Source component statuses: Different: 29, Exact: 9, Unmapped / absent: 18.

Target-only dependency module paths:

- components/CompanionCashierReview.jsx
- components/M7FinanceEvidenceHistory.jsx
- components/M7StripeTestReservation.jsx
- components/OwnerOperationRecoveryNotice.jsx
- components/PlatformBrandingRuntime.jsx
- components/PlatformPaymentHistory.jsx
- components/PosCustomerDisplayPayment.jsx
- components/ProviderReceiptHistory.jsx
- components/ProviderReceiptHistoryView.jsx
- components/StaffOperationRecoveryNotice.jsx
- components/StripeConnectDeliveryAvailability.jsx
- components/TenantAccessEvidencePanel.jsx
- components/TenantDeletionRecoveryNotice.jsx
- components/TenantFinanceSourceEvidence.jsx
- components/TenantMasterEditRecoveryNotice.jsx
- components/TenantProvisionRecoveryNotice.jsx
- components/TenantSubscriptionControl.jsx
- components/orderAlertRecordedAudio.js

## 3. Source CSS wrappers and imported assets

| Source stylesheet | Source lines | Before lines | After lines | Status | Mapped target stylesheet |
|---|---:|---:|---:|---|---|
| public/assets/css/admin-delivery-fee-row-alignment.css | 808 | 808 | 808 | Exact | react-app/public/parity/css/admin-delivery-fee-row-alignment.css |
| public/assets/css/admin-delivery-promotions.css | 308 | 308 | 308 | Exact | react-app/public/parity/css/admin-delivery-promotions.css |
| public/assets/css/admin-delivery-providers.css | 232 | 232 | 232 | Exact | react-app/public/parity/css/admin-delivery-providers.css |
| public/assets/css/admin-mobile-table.css | 591 | 591 | 591 | Exact | react-app/public/parity/css/admin-mobile-table.css |
| public/assets/css/admin-modal-retail-pos-parity.css | 264 | 264 | 264 | Exact | react-app/public/parity/css/admin-modal-retail-pos-parity.css |
| public/assets/css/admin-upload.css | 280 | 280 | 280 | Exact | react-app/public/parity/css/admin-upload.css |
| public/assets/css/cashier-qr-print.css | 109 | 109 | 109 | Exact | react-app/public/parity/css/cashier-qr-print.css |
| public/assets/css/order-delivery-workspace-theme.css | 225 | 220 | 220 | Different | react-app/public/parity/css/order-delivery-workspace-theme.css |
| public/assets/css/pos-locale-switcher-placement.css | 77 | 77 | 77 | Exact | react-app/public/parity/css/pos-locale-switcher-placement.css |
| public/assets/css/receipt-layout.css | 240 | 240 | 240 | Exact | react-app/public/parity/css/receipt-layout.css |
| public/assets/css/retail-customer-display-qr-consistency.css | 286 | 286 | 286 | Exact | react-app/public/parity/css/retail-customer-display-qr-consistency.css |
| public/assets/css/retail-customer-display-responsive.css | 534 | 534 | 534 | Exact | react-app/public/parity/css/retail-customer-display-responsive.css |
| public/assets/css/retail-customer-display.css | 114 | 114 | 114 | Exact | react-app/public/parity/css/retail-customer-display.css |
| public/assets/css/retail-pos.css | 259 | 323 | 323 | Different | react-app/public/parity/css/retail-pos.css |
| public/assets/css/waiting-queue-footer.css | 64 | 64 | 64 | Exact | react-app/public/parity/css/waiting-queue-footer.css |
| public/ui-assets/parity/css/admin-icon-polish.css | 2 | 2 | 2 | Exact | react-app/public/parity/css/admin-icon-polish.css |
| public/ui-assets/parity/css/admin-opening-hours.css | 114 | 114 | 114 | Exact | react-app/public/parity/css/admin-opening-hours.css |
| public/ui-assets/parity/css/admin-react-master-visual.css | 335 | 335 | 335 | Exact | react-app/public/parity/css/admin-react-master-visual.css |
| public/ui-assets/parity/css/admin-retail-pos-parity-source.css | 2629 | 2629 | 2629 | Exact | react-app/public/parity/css/admin-retail-pos-parity.css |
| public/ui-assets/parity/css/admin-sort.css | 112 | 112 | 112 | Exact | react-app/public/parity/css/admin-sort.css |
| public/ui-assets/parity/css/admin-store-branding.css | 226 | 369 | 369 | Different | react-app/public/parity/css/admin-store-branding.css |
| public/ui-assets/parity/css/admin-store-location.css | 206 | 206 | 206 | Exact | react-app/public/parity/css/admin-store-location.css |
| public/ui-assets/parity/css/admin-store-settings-workspace.css | 283 | 286 | 286 | Different | react-app/public/parity/css/admin-store-settings-workspace.css |
| public/ui-assets/parity/css/admin-users.css | 635 | 635 | 635 | Exact | react-app/public/parity/css/admin-users.css |
| public/ui-assets/parity/css/admin-workspace.css | 296 | 296 | 296 | Exact | react-app/public/parity/css/admin-workspace.css |
| public/ui-assets/parity/css/app.css | 310 | 310 | 310 | Exact | react-app/public/parity/css/app.css |
| public/ui-assets/parity/css/cashier-refresh.css | 713 | 713 | 713 | Exact | react-app/public/parity/css/cashier-refresh.css |
| public/ui-assets/parity/css/cashier-table-qr-modern.css | 305 | 305 | 305 | Exact | react-app/public/parity/css/cashier-table-qr-modern.css |
| public/ui-assets/parity/css/hybrid-billing-report.css | 22 | 22 | 22 | Exact | react-app/public/parity/css/hybrid-billing-report.css |
| public/ui-assets/parity/css/hybrid-billing-review.css | 93 | 93 | 93 | Exact | react-app/public/parity/css/hybrid-billing-review.css |
| public/ui-assets/parity/css/i18n.css | 230 | 230 | 230 | Exact | react-app/public/parity/css/i18n.css |
| public/ui-assets/parity/css/icons.css | 535 | 535 | 535 | Exact | react-app/public/parity/css/icons.css |
| public/ui-assets/parity/css/kitchen-item-editor.css | 284 | 284 | 284 | Exact | react-app/public/parity/css/kitchen-item-editor.css |
| public/ui-assets/parity/css/menu-pagination.css | 98 | 98 | 98 | Exact | react-app/public/parity/css/menu-pagination.css |
| public/ui-assets/parity/css/menu-qr.css | 259 | 259 | 259 | Exact | react-app/public/parity/css/menu-qr.css |
| public/ui-assets/parity/css/order-delivery-workspace-theme.css | 220 | 220 | 220 | Exact | react-app/public/parity/css/order-delivery-workspace-theme.css |
| public/ui-assets/parity/css/platform-contact-settings.css | 248 | 248 | 248 | Exact | react-app/public/parity/css/platform-contact-settings.css |
| public/ui-assets/parity/css/platform-google-login-settings.css | 251 | 251 | 251 | Exact | react-app/public/parity/css/platform-google-login-settings.css |
| public/ui-assets/parity/css/platform-owners-modern.css | 636 | 636 | 636 | Exact | react-app/public/parity/css/platform-owners-modern.css |
| public/ui-assets/parity/css/platform-pricing-page.css | 378 | 378 | 378 | Exact | react-app/public/parity/css/platform-pricing-page.css |
| public/ui-assets/parity/css/platform-threshold-schedule.css | 317 | 317 | 317 | Exact | react-app/src/ui/platform-threshold-schedule.css |
| public/ui-assets/parity/css/public-contact.css | 175 | 175 | 175 | Exact | react-app/public/parity/css/public-contact.css |
| public/ui-assets/parity/css/quick-order.css | 1867 | 1867 | 1867 | Exact | react-app/public/parity/css/quick-order.css |
| public/ui-assets/parity/css/retail-pos.css | 323 | 323 | 323 | Exact | react-app/public/parity/css/retail-pos.css |
| public/ui-assets/parity/css/revenue-share-report.css | 907 | 910 | 910 | Different | react-app/public/parity/css/revenue-share-report.css |
| public/ui-assets/parity/css/revenue-share-slip-dialog.css | 71 | 71 | 71 | Exact | react-app/public/parity/css/revenue-share-slip-dialog.css |
| public/ui-assets/parity/css/source-admin-sales-report-retail-pos-parity.css | 2205 | 2205 | 2205 | Exact | react-app/public/parity/css/admin-sales-report-retail-pos-parity.css |
| public/ui-assets/parity/css/source-sales-report-modern.css | 684 | 684 | 684 | Exact | react-app/public/parity/css/sales-report-modern.css |
| public/ui-assets/parity/css/source-sales-report-period-tabs.css | 57 | 57 | 57 | Exact | react-app/public/parity/css/sales-report-period-tabs.css |
| public/ui-assets/parity/css/source-sales-report.css | 1 | 1 | 1 | Exact | react-app/public/parity/css/sales-report.css |
| public/ui-assets/parity/css/store-hero-branding.css | 289 | 289 | 289 | Exact | react-app/public/parity/css/store-hero-branding.css |
| public/ui-assets/parity/css/super-admin-header.css | 121 | 121 | 121 | Exact | react-app/public/parity/css/super-admin-header.css |
| public/ui-assets/parity/css/sweet-dialog.css | 69 | 69 | 69 | Exact | react-app/public/parity/css/sweet-dialog.css |
| public/ui-assets/parity/css/tenant-admin-clarity.css | 1693 | 1693 | 1693 | Exact | react-app/public/parity/css/tenant-admin-clarity.css |
| public/ui-assets/parity/css/tenant-admin-compact.css | 370 | 370 | 370 | Exact | react-app/public/parity/css/tenant-admin-compact.css |
| public/ui-assets/parity/css/tenant-admin.css | 410 | 410 | 410 | Exact | react-app/public/parity/css/tenant-admin.css |
| public/ui-assets/parity/css/tenant-card-independent-height.css | 45 | 45 | 45 | Exact | react-app/public/parity/css/tenant-card-independent-height.css |
| public/ui-assets/parity/css/waiting-queue-customer.css | 268 | 268 | 268 | Different | react-app/public/parity/css/waiting-queue-customer.css |
| public/ui-assets/parity/css/waiting-queue-display.css | 91 | 91 | 91 | Different | react-app/public/parity/css/waiting-queue-display.css |
| public/ui-assets/parity/css/waiting-queue.css | 1594 | 1594 | 1594 | Exact | react-app/public/parity/css/waiting-queue.css |
| resources/css/react-port-admin-lalamove-wallet.css | 120 | 120 | 120 | Exact | react-app/public/parity/css/admin-wallet-source-wrapper.css |
| resources/css/react-port-admin-qr.css | 46 | 0 | 41 | Source rules (import/root adaptation) | react-app/src/ui/react-port-admin-qr.css |
| resources/css/react-port-admin-sales-report.css | 60 | 59 | 54 | Source rules (import/root adaptation) | react-app/src/ui/react-port-admin-sales-report.css |
| resources/css/react-port-admin-store-dynamic.css | 204 | 217 | 217 | Different | react-app/public/parity/css/admin-store-source-dynamic.css |
| resources/css/react-port-admin-store-master.css | 1133 | 1119 | 1119 | Different | react-app/public/parity/css/admin-store-source-wrapper.css |
| resources/css/react-port-admin-users-polish.css | 366 | 366 | 366 | Exact | react-app/public/parity/css/staff-modern-port.css |
| resources/css/react-port-admin-users.css | 54 | 53 | 49 | Source rules (import/root adaptation) | react-app/src/ui/react-port-admin-users.css |
| resources/css/react-port-cashier-receipt.css | 104 | 103 | 102 | Source rules (import/root adaptation) | react-app/src/ui/react-port-cashier-receipt.css |
| resources/css/react-port-cashier-table-qr.css | 61 | 0 | 56 | Source rules (import/root adaptation) | react-app/src/ui/react-port-cashier-table-qr.css |
| resources/css/react-port-cashier.css | 204 | 199 | 199 | Source rules (import/root adaptation) | react-app/src/ui/react-port-cashier.css |
| resources/css/react-port-dynamic-auto.css | 91 | 91 | 91 | Exact | react-app/src/ui/react-port-dynamic-auto.css |
| resources/css/react-port-dynamic-field.css | 284 | 284 | 284 | Exact | react-app/src/ui/dynamic-field.css |
| resources/css/react-port-hybrid-billing.css | 3 | 0 | 0 | Unmapped / absent | — |
| resources/css/react-port-kitchen.css | 214 | 209 | 209 | Source rules (import/root adaptation) | react-app/src/ui/react-port-kitchen.css |
| resources/css/react-port-m7-platform-payment-history.css | 345 | 354 | 354 | Different | react-app/src/ui/platform-payment-history.css |
| resources/css/react-port-new-tenant-setup.css | 80 | 80 | 80 | Exact | react-app/src/ui/react-port-new-tenant-setup.css |
| resources/css/react-port-order-header-compact.css | 169 | 169 | 169 | Exact | react-app/src/ui/react-port-order-header-compact.css |
| resources/css/react-port-order-revisions.css | 256 | 256 | 256 | Exact | react-app/src/ui/cashier-source-order-revisions.css |
| resources/css/react-port-platform-accordion.css | 228 | 228 | 228 | Exact | react-app/src/ui/platform-card-accordion.css |
| resources/css/react-port-platform-collection.css | 99 | 99 | 99 | Exact | react-app/src/ui/platform-collection.css |
| resources/css/react-port-platform-contact.css | 22 | 21 | 16 | Source rules (import/root adaptation) | react-app/src/ui/react-port-platform-contact.css |
| resources/css/react-port-platform-mobile-containment.css | 47 | 47 | 47 | Source rules (import/root adaptation) | react-app/src/ui/react-port-platform-mobile-containment.css |
| resources/css/react-port-platform-owners.css | 41 | 33 | 36 | Source rules (import/root adaptation) | react-app/src/ui/PlatformOwnersPage-dynamic.css |
| resources/css/react-port-platform-pricing.css | 8 | 0 | 0 | Unmapped / absent | — |
| resources/css/react-port-platform-receiver-redesign.css | 58 | 58 | 58 | Exact | react-app/src/ui/platform-receiver-redesign.css |
| resources/css/react-port-platform-tenants.css | 50 | 39 | 41 | Source rules (import/root adaptation) | react-app/src/ui/react-port-platform-tenants.css |
| resources/css/react-port-pos-customer-display.css | 37 | 33 | 33 | Source rules (import/root adaptation) | react-app/src/ui/react-port-pos-customer-display.css |
| resources/css/react-port-quick-order-redesign.css | 766 | 766 | 766 | Exact | react-app/src/ui/react-port-quick-order-redesign.css |
| resources/css/react-port-quick-order.css | 89 | 85 | 85 | Source rules (import/root adaptation) | react-app/src/ui/react-port-quick-order.css |
| resources/css/react-port-revenue-share-cascade-isolation.css | 2613 | 0 | 0 | Unmapped / absent | — |
| resources/css/react-port-revenue-share.css | 86 | 83 | 83 | Source rules (import/root adaptation) | react-app/src/ui/react-port-revenue-share.css |
| resources/css/react-port-safe-order-actions.css | 505 | 505 | 505 | Exact | react-app/src/ui/kitchen-source-safe-actions.css |
| resources/css/react-port-sales-presentation-polish.css | 422 | 422 | 422 | Exact | react-app/src/ui/react-port-sales-presentation-polish.css |
| resources/css/react-port-telegram-order-focus.css | 9 | 9 | 9 | Exact | react-app/src/ui/cashier-source-telegram-focus.css |
| resources/css/react-port-tenant-control-panel.css | 605 | 605 | 605 | Exact | react-app/src/ui/react-port-tenant-control-panel.css |
| resources/css/react-port-tenant-report-desktop-row.css | 148 | 148 | 148 | Exact | react-app/src/ui/react-port-tenant-report-desktop-row.css |
| resources/css/react-port-waiting-customer.css | 5 | 0 | 0 | Unmapped / absent | — |
| resources/css/react-port-waiting-display.css | 4 | 0 | 0 | Unmapped / absent | — |
| resources/css/react-port-waiting-queue.css | 8 | 0 | 0 | Unmapped / absent | — |
| resources/css/react-port-wallet-review.css | 319 | 319 | 319 | Exact | react-app/src/ui/react-port-wallet-review.css |
| resources/css/super-admin-notification-bell.css | 123 | 123 | 123 | Exact | react-app/src/ui/super-admin-notification-bell.css |

Source CSS files in inventory: 101. Different: 10, Exact: 71, Source rules (import/root adaptation): 14, Unmapped / absent: 6.
Mappings by explicit known aliases/same basename are a review aid; an unmapped file is not proof its rules are absent from a different bundled asset.

## 4. Rebase decisions and remaining gaps

- Copied source PromotionEditor and promotion serialization/order; source admin load-error layout; source Cashier Takeaway/Walk-in/Table bill cards; source kitchen Bangkok timestamp and item-delete icon while preserving Firebase authorization and dispatch guards.
- Copied source shared presentation modules, source i18n strings and merchant slip-provider naming. Existing Firebase data/commands are not replaced by Go/Laravel calls. Provider codes and raw review reasons remain hidden from cashier display.
- Source Admin QR and Cashier Table QR print isolation styles added. Existing route style-loading strategy remains. Prior mobile/compatibility overrides have not been discarded merely to match line counts.
- RevenueShareReport, AdminTenants, wallet/provider pairing and payment/notification components still need source-first presentation extraction with Firebase adapters. Missing source-only components are not silently stubbed or imported unused.
- This inventory is not a visual acceptance report. Browser parity across all pages and full production payment-flow verification remain required.
