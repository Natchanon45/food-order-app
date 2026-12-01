import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {categoryMetadata, categoryMatchesStatus, nextCategorySortOrder} from "../../react-app/src/data/retailCategoryMetadata.mjs";
const read=name=>readFileSync("react-app/src/pages/"+name+"Page.jsx","utf8");
const masters=["PosProducts","PosStockCounts","PosStockMovements","PosPurchases","PosPayables","PosCustomers","PosSuppliers","PosSettings"];
test("POS master pages no longer use cached account role grants, and failed reads show retry",()=>{
 for(const name of masters){
  const page=read(name);
  assert.doesNotMatch(page,/localStorage.getItem\("retail_pos_roles_v1"\)/,name);
  assert.doesNotMatch(page,/role:\s*posSession\?\.role/,name);
  assert.match(page,/if\(workspaceReadError\)return <PageReadyOverlay error/,name);
  assert.match(page,/if\(alive\)setWorkspaceReadError\(true\)/,name);
 }
});
test("stock movement export respects quantity visibility and typed movement",()=>{
 const page=read("PosStockMovements");
 assert.match(page,/canExport = canViewQuantity && hasMovementPermission/);
 assert.match(page,/MOVEMENT_TYPES.includes\(serverType\)/);
});
test("catalog import and staff configuration require successful initial reads",()=>{
 assert.match(read("PosCatalog"),/catalogReadError \|\| loading \|\| !initialReady \|\| !pendingRows.length/);
 assert.match(read("PosUsers"),/if\(usersReadError\)return <PageReadyOverlay error/);
});
test("returns and shifts surface watch errors; tax ledger rejects failed remote reads",()=>{
 assert.match(read("PosReturns"),/watchPosReturnsParity\(tenant.id, rows => setHistory\(rows\),onWatchError\)/);
 assert.match(read("PosShifts"),/POS_SHIFTS_WATCH_FAILED.*setLoadError/);
 assert.match(read("PosTaxInvoices"),/Promise.all\(\[listPosTaxInvoices\(tenant.id\),listPosSales\(tenant.id\)\]\)/);
});

test("POS category metadata preserves disabled status and validates integer sort order",()=>{
 assert.deepEqual(categoryMetadata({sortOrder:"12"},{active:false,sortOrder:3}),{active:false,sortOrder:12});
 assert.deepEqual(categoryMetadata({active:false,sortOrder:0}),{active:false,sortOrder:0});
 assert.deepEqual(categoryMetadata({}, {active:false,sortOrder:999}),{active:false,sortOrder:999});
 assert.deepEqual(categoryMetadata({}, {}, 4),{active:true,sortOrder:4});
 for(const value of ["", " ", "1e2", "1.5", -1, 1000001, NaN, Infinity, true, null, [], {}])
  assert.throws(()=>categoryMetadata({sortOrder:value}),/CATEGORY_SORT_INVALID/);
 for(const value of ["false", 0, 1, null, {}, []])
  assert.throws(()=>categoryMetadata({active:value}),/CATEGORY_ACTIVE_INVALID/);
 assert.equal(nextCategorySortOrder([]),1);
 assert.equal(nextCategorySortOrder([{sortOrder:10},{sortOrder:31},{sortOrder:2}]),32);
 assert.equal(nextCategorySortOrder([{sortOrder:1000000}]),1000000);
});
test("POS category active filter is independent of category usage and derived rows",()=>{
 const active={active:true,productCount:0};
 const inactive={active:false,productCount:1};
 const derived={derived:true,active:true,productCount:3};
 for(const [status,expected] of [["all",3],["active",1],["inactive",1],["used",1],["empty",1],["derived",1]])
  assert.equal([active,inactive,derived].filter(item=>categoryMatchesStatus(item,status)).length,expected);
 assert.equal(categoryMatchesStatus(inactive,"used"),true);
 assert.equal(categoryMatchesStatus(derived,"active"),false);
});
test("POS category editor uses existing scoped data adapter and no inventory change for metadata-only edits",()=>{
 const page=read("PosProducts");
 const adapter=readFileSync("react-app/src/data/retailProductsData.js","utf8");
 const fields=readFileSync("react-app/src/components/PosCategoryMetadataFields.jsx","utf8");
 assert.match(page,/<PosCategoryMetadataFields sortOrder=\{categorySortOrder\}/);
 assert.match(fields,/id="categorySortOrder"[^>]+type="number"[^>]+min="0"[^>]+max="1000000"/);
 assert.match(fields,/id="categoryActive"[^>]+type="checkbox"/);
 assert.match(page,/categoryMetadata\(\{active:categoryActive, sortOrder:categorySortOrder\}\)/);
 assert.match(page,/categoryMatchesStatus\(item, categoryStatus\)/);
 assert.match(page,/categoryEditing && !categoryEditing.derived \? !canEdit : !canCreate/);
 assert.match(page,/if \(reopenProductAfterCategory && !metadata.active\)/);
 assert.match(adapter,/categoryMetadata\(category, existing \|\| \{\}, categories.length \* 10\)/);
 assert.match(adapter,/if \(source && \(sourceIsDerived \|\| cleanName\(source.name\) !== name/);
 assert.match(page,/categories.filter\(item => item.active !== false/);
 for(const locale of Object.values(JSON.parse(readFileSync("react-app/src/i18n/parity-translations.json","utf8")))){
  for(const field of ["sort_order","active","sort_invalid","active_invalid","picker_active_required","metadata_hint"])
   assert.ok(locale.pos_products.category_form[field],field);
  assert.ok(locale.pos_products.categories.status_active);
  assert.ok(locale.pos_products.categories.status_inactive);
 }
});
