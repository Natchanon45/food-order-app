import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {execFileSync} from "node:child_process";
const sourceCommit="6d4ac1f0044a5106c2d063a1b69534f3a371683f";
const root="tools/payment-companion-android/app/src/main/java/com/lukkaja/companion/";
const read=p=>readFileSync(p,"utf8");
const upstream=p=>execFileSync("git",["-C","../lukkhaja","show",sourceCommit+":"+p],{encoding:"utf8"});
test("PG Notify widget and system notification presentation match source except branding",t=>{
 if(!existsSync("../lukkhaja/.git"))return t.skip("Source checkout not present");
 for(const file of ["src/lk_shop_ui.dart","src/lk_system_notices.dart"]){
  const p="apps/lk-shop/lib/"+file;
  assert.equal(read(p),upstream(p).replaceAll("LK Shop","PG Notify").replaceAll("assets/lk_shop_app_icon_1024.png","assets/pg_notify_icon.png"));
 }
});
test("PG Connect restored source screen and footer; explicit consent and target-only transport remain",t=>{
 const main=read(root+"MainActivity.java"),client=read(root+"CompanionClient.java");
 assert.match(main,/รับแจ้งเงินเข้า • LINE หรือแอปธนาคาร/);
 assert.match(main,/add\(consentCard,disconnectButton,0\)/);
 assert.doesNotMatch(main,/rawCheckbox/);
 const consent=main.slice(main.indexOf("consentCard=card(outer)"),main.indexOf("LinearLayout resetCard=card(outer)"));
 assert.equal((consent.match(/new CheckBox\(this\)/g)||[]).length,1);
 assert.match(consent,/if\(checked&&!settings.rawEnabled\(\)\)/);
 assert.match(consent,/setPositiveButton\("เปิดใช้งาน"[\s\S]*?settings.setRawEnabled\(true\);[\s\S]*?settings.setEnabled\(true\);/);
 assert.match(consent,/setNegativeButton\("ยกเลิก",null\)/);
 assert.match(main,/serverInput.setEnabled\(false\)/);
 assert.doesNotMatch(main,/https:\/\/www\.lukkaja\.com/);
 assert.match(client,/api\/platform\/connect\/device\/notifications/);
 assert.match(read(root+"SecureSettings.java"),/getBoolean\("rawEnabled", false\)/);
 if(!existsSync("../lukkhaja/.git"))return t.skip("Source checkout not present");
 assert.equal(read(root+"CompanionVersionFooter.java"),upstream(root+"CompanionVersionFooter.java").replaceAll("LK Connect","PG Connect"));
 assert.equal(read(root+"CompanionLineRecovery.java"),upstream(root+"CompanionLineRecovery.java"));
});
