import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("no new Superadmin membership approval or merchant request UI",()=>{
 const read=p=>readFileSync(p,"utf8");
 assert.doesNotMatch(read("react-app/src/components/TenantControlPanel.jsx"),/M7PlatformMembershipReview/);
 const card=read("react-app/src/components/RevenueShareMembershipCard.jsx");
 assert.doesNotMatch(card,/submitMembershipConsent|ส่งคำขอ|รอการอนุมัติ|policyState/);
 assert.match(card,/subscriptionPricingSnapshot/);
 const server=read("functions/m7-membership-acceptance.js");
 for(const name of ["submitOwnM7MembershipConsent","reviewPlatformM7MembershipConsent"])
  assert.ok(server.includes('exports.'+name+'=onCall({...opts,cpu:"gcf_gen1",concurrency:1,maxInstances:1},()=>fail("failed-precondition","MEMBERSHIP_APPROVAL_RETIRED"))'));
});
