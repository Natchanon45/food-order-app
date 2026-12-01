#!/usr/bin/env python3
"""Read-only, repeatable staff UI inventory against a pinned Source git tree.

Counts physical files/lines, not visual acceptance. Source/target transport,
authorization and feature availability are intentionally not normalized away.
"""
import argparse
import hashlib
import io
import posixpath
import re
import subprocess
import tarfile
from pathlib import Path
from collections import defaultdict

ROOT = Path(__file__).resolve().parents[1]
P = "resources/js/react-port/"
T = "react-app/src/"
GROUPS = {
    "Admin / Superadmin": [
        "AdminPage", "AdminQrPage", "AdminSalesReportPage", "AdminTenantsPage",
        "AdminUsersPage", "PlatformPage", "PlatformContactPage", "PlatformOwnersPage",
        "PlatformPricingPage", "RevenueShareReportPage", "HybridBillingReportPage",
        "HybridBillingReviewPage", "SaasSetupPage",
    ],
    "Cashier": ["CashierPage", "CashierReceiptPage", "CashierTableQrPage", "QuickOrderPage",
                "WaitingQueuePage", "WaitingQueueCustomerPage", "WaitingQueueDisplayPage",
                "PosCustomerDisplayPage"],
    "Kitchen": ["KitchenPage"],
}
WRAPPERS = [
    "react-port-admin-lalamove-wallet", "react-port-admin-qr", "react-port-admin-sales-report",
    "react-port-admin-store-dynamic", "react-port-admin-store-master", "react-port-admin-users",
    "react-port-admin-users-polish", "react-port-cashier-receipt", "react-port-cashier-table-qr",
    "react-port-cashier", "react-port-kitchen", "react-port-dynamic-field", "react-port-dynamic-auto",
    "react-port-hybrid-billing", "react-port-m7-platform-payment-history", "react-port-order-header-compact",
    "react-port-order-revisions", "react-port-platform-accordion", "react-port-platform-collection",
    "react-port-platform-contact", "react-port-platform-mobile-containment", "react-port-platform-owners",
    "react-port-platform-pricing", "react-port-platform-receiver-redesign", "react-port-platform-tenants",
    "react-port-revenue-share-cascade-isolation", "react-port-revenue-share",
    "react-port-safe-order-actions", "react-port-sales-presentation-polish", "react-port-telegram-order-focus",
    "react-port-tenant-control-panel", "react-port-tenant-report-desktop-row", "react-port-waiting-queue",
    "react-port-waiting-customer", "react-port-waiting-display", "react-port-wallet-review",
    "super-admin-notification-bell", "react-port-new-tenant-setup", "react-port-quick-order",
    "react-port-quick-order-redesign", "react-port-pos-customer-display",
]
ALIASES = {
    "admin-retail-pos-parity-source.css": "react-app/public/parity/css/admin-retail-pos-parity.css",
    "react-port-admin-lalamove-wallet.css": "react-app/public/parity/css/admin-wallet-source-wrapper.css",
    "react-port-admin-store-dynamic.css": "react-app/public/parity/css/admin-store-source-dynamic.css",
    "react-port-admin-store-master.css": "react-app/public/parity/css/admin-store-source-wrapper.css",
    "react-port-admin-users-polish.css": "react-app/public/parity/css/staff-modern-port.css",
    "react-port-dynamic-field.css": T+"ui/dynamic-field.css",
    "react-port-order-revisions.css": T+"ui/cashier-source-order-revisions.css",
    "react-port-platform-accordion.css": T+"ui/platform-card-accordion.css",
    "react-port-platform-collection.css": T+"ui/platform-collection.css",
    "react-port-platform-owners.css": T+"ui/PlatformOwnersPage-dynamic.css",
    "react-port-platform-receiver-redesign.css": T+"ui/platform-receiver-redesign.css",
    "react-port-m7-platform-payment-history.css": T+"ui/platform-payment-history.css",
    "react-port-safe-order-actions.css": T+"ui/kitchen-source-safe-actions.css",
    "react-port-telegram-order-focus.css": T+"ui/cashier-source-telegram-focus.css",
}
IMPORT = re.compile(r'(?:\bfrom\s+|\bimport\s*)["\']([^"\']+)["\']')
CSS_IMPORT = re.compile(r'@import\s+(?:url\()?["\']([^"\']+)["\']')
EXTS = ("", ".jsx", ".js", ".mjs", "/index.jsx", "/index.js")

def git(repo,*args):
    return subprocess.check_output(["git","-C",str(repo),*args])

def tree(repo,ref,paths):
    blob=git(repo,"archive",ref,*paths)
    with tarfile.open(fileobj=io.BytesIO(blob)) as archive:
        return {m.name:archive.extractfile(m).read().decode("utf-8",errors="replace")
                for m in archive if m.isfile() and m.name.endswith((".jsx",".js",".mjs",".css"))}

def working_tree():
    paths=["react-app/src","react-app/public/parity/css"]
    return {str(p.relative_to(ROOT)):p.read_text(encoding="utf-8",errors="replace")
            for path in paths for p in (ROOT/path).rglob("*")
            if p.is_file() and p.suffix in (".jsx",".js",".mjs",".css")}

def lc(s):
    return len(s.splitlines()) if s is not None else 0

def resolved(spec,file,files,target=False):
    if spec.startswith("@/") and target:
        base=T+spec[2:]
    elif spec.startswith("."):
        base=posixpath.normpath(posixpath.join(posixpath.dirname(file),spec))
    else:
        return None
    return next((base+ext for ext in EXTS if base+ext in files),None)

def components(files,pages,target=False):
    prefix=(T if target else P)+"components/"
    visited=set()
    stack=list(pages)
    result=set()
    while stack:
        f=stack.pop()
        if f in visited or f not in files:continue
        visited.add(f)
        for spec in IMPORT.findall(files[f]):
            q=resolved(spec,f,files,target)
            if q and q.startswith(prefix):
                result.add(q);stack.append(q)
    return result

def css_rules(text):
    stripped = re.sub(r'^\s*@import[^;]+;','',text,flags=re.M).replace("#lukkaja-auth-root","#root")
    return "\n".join(line.strip() for line in stripped.splitlines() if line.strip())

def normalize_js(text):
    # Only import aliases are normalized here. No functional rewrite.
    return re.sub(r'(["\'])@/(components|utils|data|i18n|hooks|auth|tenant|config)/',r'\1../\2/',text).strip()

def css_target(source,text,files):
    name=posixpath.basename(source)
    # Match declared aliases first, then an exact same-basename candidate.
    candidates=[ALIASES.get(name),T+"ui/"+name,"react-app/public/parity/css/"+name]
    candidates=[p for p in candidates if p and p in files]
    if not candidates:
        alias=name.removeprefix("source-")
        for p in (T+"ui/"+alias,"react-app/public/parity/css/"+alias):
            if p in files:candidates.append(p)
    if not candidates:return None
    return next((p for p in candidates if files[p]==text),candidates[0])

def status(a,b,kind):
    if b is None:return "Unmapped / absent"
    if a==b:return "Exact"
    if kind=="CSS" and css_rules(a)==css_rules(b):return "Source rules (import/root adaptation)"
    if kind=="Component" and normalize_js(a)==normalize_js(b):return "Import alias only"
    return "Different"

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--source",default=str(ROOT.parent/"lukkhaja"))
    ap.add_argument("--source-ref",default="6d4ac1f0044a5106c2d063a1b69534f3a371683f")
    ap.add_argument("--before",default="1cd549aebefec482e5d9b09ef657eff6eb2d640a")
    ap.add_argument("--output",default=str(ROOT/"docs/staff-ui-parity-audit.md"))
    args=ap.parse_args()
    source=Path(args.source)
    source_sha=git(source,"rev-parse",args.source_ref).decode().strip()
    before_sha=git(ROOT,"rev-parse",args.before).decode().strip()
    s=tree(source,source_sha,["resources/js/react-port","resources/css","public/ui-assets/parity/css","public/assets/css"])
    b=tree(ROOT,before_sha,["react-app/src","react-app/public/parity/css"])
    a=working_tree()
    page_names=[n for names in GROUPS.values() for n in names]
    sp=[P+"pages/"+n+".jsx" for n in page_names]
    tp=[T+"pages/"+n+".jsx" for n in page_names]
    sc=components(s,sp);bc=components(b,tp,True);ac=components(a,tp,True)
    css=set("resources/css/"+n+".css" for n in WRAPPERS if "resources/css/"+n+".css" in s)
    queue=list(css)
    while queue:
        f=queue.pop()
        for spec in CSS_IMPORT.findall(s[f]):
            if not spec.startswith("."):continue
            q=posixpath.normpath(posixpath.join(posixpath.dirname(f),spec))
            if q in s and q.endswith(".css") and q not in css:css.add(q);queue.append(q)
    # Raw line counts reflect the actual files, even if source API and target API differ.
    rows=[]
    for g,names in GROUPS.items():
        for n in names:
            p=P+"pages/"+n+".jsx";q=T+"pages/"+n+".jsx"
            rows.append((g,n,lc(s.get(p)),lc(b.get(q)),lc(a.get(q))))
    crows=[]
    for p in sorted(sc):
        q=T+p[len(P):]
        crows.append((p[len(P):],lc(s[p]),lc(b.get(q)),lc(a.get(q)),status(s[p],a.get(q),"Component"),"yes" if q in ac else "no"))
    cssrows=[]
    for p in sorted(css):
        bp=css_target(p,s[p],b);apath=css_target(p,s[p],a)
        cssrows.append((p,lc(s[p]),lc(b.get(bp)),lc(a.get(apath)),status(s[p],a.get(apath),"CSS"),apath or "—"))
    def tally(items,index):
        d=defaultdict(int)
        for item in items:d[item[index]]+=1
        return ", ".join(f"{k}: {v}" for k,v in sorted(d.items()))
    out=[
        "# Staff UI source-parity audit",
        "",
        f"- Source: `cosmatch/lukkhaja` / `feature/react-golang-vite-tailwind-axios` / `{source_sha}`",
        f"- Target: `Natchanon45/food-order-app` / `feature/react-firebase-port`",
        f"- Before: `{before_sha}`; after: audited target working tree (committed with this report).",
        "- Scope: restaurant admin, superadmin, cashier, kitchen, related reports and queue/customer-display screens. No other retail POS pages or storefront checkout pages.",
        "- Source route aliases `/admin` and `/admin/store-settings` both render AdminPage; dormant AdminStoreMasterPage.jsx is not a missing active page.",
        "- Counts are physical file lines, not rendered-screen equivalence. Different server transport, guard logic and source-only provider features remain explicit differences. CSS inventory is selected Source page/shared wrappers and their recursively resolved imports, not a claim about browser cascade.",
        "",
        "## 1. Active JSX pages",
        "",
        "| Group | Source page | Source lines | Before lines | After lines | Delta vs source |",
        "|---|---|---:|---:|---:|---:|",
    ]
    for g,n,x,y,z in rows:out.append(f"| {g} | {n}.jsx | {x} | {y} | {z} | {z-x:+d} |")
    total=[sum(r[i] for r in rows) for i in (2,3,4)]
    out += [f"| **Total** | **{len(rows)} files** | **{total[0]}** | **{total[1]}** | **{total[2]}** | **{total[2]-total[0]:+d}** |",
            "",f"Active target page files: {sum(p in a for p in tp)}/{len(sp)}. Source component dependency modules: {len(sc)}. Target component dependency modules: before {len(bc)}, after {len(ac)}.",
            "", "## 2. Source component dependency modules", "",
            "Both JSX and imported JS/MJS support modules under components/ are included. Target-only Firebase components are not counted as missing Source components.",
            "", "| Source component | Source lines | Before lines | After lines | Status | Active in Target dependency graph |",
            "|---|---:|---:|---:|---|---|"]
    for p,x,y,z,st,active in crows:out.append(f"| {p} | {x} | {y} | {z} | {st} | {active} |")
    out += ["", f"Source component statuses: {tally(crows,4)}.",
            "", "Target-only dependency module paths:", ""]
    out += ["- "+p[len(T):] for p in sorted(ac) if P+p[len(T):] not in sc]
    out += ["", "## 3. Source CSS wrappers and imported assets", "",
            "| Source stylesheet | Source lines | Before lines | After lines | Status | Mapped target stylesheet |",
            "|---|---:|---:|---:|---|---|"]
    for p,x,y,z,st,q in cssrows:out.append(f"| {p} | {x} | {y} | {z} | {st} | {q} |")
    out += ["", f"Source CSS files in inventory: {len(cssrows)}. {tally(cssrows,4)}.",
            "Mappings by explicit known aliases/same basename are a review aid; an unmapped file is not proof its rules are absent from a different bundled asset.",
            "", "## 4. Rebase decisions and remaining gaps", "",
            "- Copied source PromotionEditor and promotion serialization/order; source admin load-error layout; source Cashier Takeaway/Walk-in/Table bill cards; source kitchen Bangkok timestamp and item-delete icon while preserving Firebase authorization and dispatch guards.",
            "- Copied source shared presentation modules, source i18n strings and merchant slip-provider naming. Existing Firebase data/commands are not replaced by Go/Laravel calls. Provider codes and raw review reasons remain hidden from cashier display.",
            "- Source Admin QR and Cashier Table QR print isolation styles added. Existing route style-loading strategy remains. Prior mobile/compatibility overrides have not been discarded merely to match line counts.",
            "- RevenueShareReport, AdminTenants, wallet/provider pairing and payment/notification components still need source-first presentation extraction with Firebase adapters. Missing source-only components are not silently stubbed or imported unused.",
            "- This inventory is not a visual acceptance report. Browser parity across all pages and full production payment-flow verification remain required.", ""]
    Path(args.output).write_text("\n".join(out),encoding="utf-8")
    print(f"Pages: {len(rows)}, source/before/after lines: {total}")
    print(f"Components: source {len(sc)}, target before {len(bc)}, after {len(ac)}; {tally(crows,4)}")
    print(f"CSS: source {len(cssrows)}; {tally(cssrows,4)}")
    for g in GROUPS:
        rr=[r for r in rows if r[0]==g]
        print(g,len(rr),*[sum(r[i] for r in rr) for i in (2,3,4)])
    print(args.output)

if __name__=="__main__":main()
