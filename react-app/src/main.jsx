import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { I18nProvider } from "@/i18n/I18nProvider";
import { AuthProvider } from "@/auth/AuthProvider";
import { TenantProvider } from "@/tenant/TenantProvider";
import { PlatformBrandingRuntime } from "@/components/PlatformBrandingRuntime";
import { FormValidationUi } from "@/components/FormValidationUi";
import { FormDynamicEnhancer } from "@/components/FormDynamicEnhancer";
import "@/ui/toast-top-layer";
import "@/ui/horizontalScrollEnhancer";
import "@/ui/app-modal-standard.js";
import "@/ui/react-port-modal-standard.css";
import "@/ui/react-port-dynamic-auto.css";
import "@/ui/react-port-viewport-footer.css";
import "@/ui/react-port-platform-mobile-containment.css";
import "@/ui/react-port-sales-presentation-polish.css";
import "@/ui/react-port-order-button-font-weight.css";
import App from "@/app/App";
import "@/ui/react-port-revenue-share-cascade-isolation.css";
import "@/ui/react-port-platform-cascade-isolation.css";

const reactAlias = location.pathname === "/react" || location.pathname.startsWith("/react/");
if (reactAlias) {
  const canonicalPath = location.pathname === "/react"
    ? "/"
    : location.pathname.slice("/react".length) || "/";
  location.replace(`${canonicalPath}${location.search}${location.hash}`);
} else {
  window.__lukkhajaReactEntryLoaded?.();

  ReactDOM.createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <I18nProvider>
        <FormValidationUi />
        <FormDynamicEnhancer />
        <AuthProvider>
          <TenantProvider>
            <PlatformBrandingRuntime />
            <BrowserRouter basename="/">
              <App />
            </BrowserRouter>
          </TenantProvider>
        </AuthProvider>
      </I18nProvider>
    </React.StrictMode>,
  );
}
