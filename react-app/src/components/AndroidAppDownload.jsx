import {useEffect,useState} from "react";
import "@/ui/android-app-download.css";
const APPS={
 connect:{name:"PG Connect",file:"PG_Connect",manifest:"pg-connect",icon:"android2"},
 notify:{name:"PG Notify",file:"PG_Notify",manifest:"pg-notify",icon:"bell-fill"}
};
export function validAndroidManifest(kind,m){
 const app=APPS[kind];
 return Boolean(app&&m&&typeof m.version==="string"&&/^\d+\.\d+\.\d+$/.test(m.version)&&
 Number.isInteger(m.buildCode)&&m.buildCode>0&&m.buildCode<=9999&&
 (m.mode==="notification_uat"||(kind==="connect"&&m.mode==="pairing_only"))&&
 m.path===`/downloads/${app.file}_V${m.version}_${String(m.buildCode).padStart(4,"0")}.apk`&&
 /^[a-f0-9]{64}$/.test(m.sha256)&&Number.isInteger(m.sizeBytes)&&m.sizeBytes>0);
}
export function useAndroidDownload(kind){
 const [apk,setApk]=useState(null);
 useEffect(()=>{
  let active=true;
  const app=APPS[kind];
  if(!app)return;
  fetch("/downloads/"+app.manifest+".json",{cache:"no-store"}).then(async r=>{
   if(!r.ok)throw Error("APK_MANIFEST_UNAVAILABLE");
   const m=await r.json();
   if(active)setApk(validAndroidManifest(kind,m)?m:null);
  }).catch(()=>{if(active)setApk(null);});
  return()=>{active=false;};
 },[kind]);
 return apk;
}
export function AndroidAppDownload({kind}){
 const apk=useAndroidDownload(kind),app=APPS[kind];
 return <div className="android-app-download" data-android-app={kind}>
  <span className="android-app-download-icon" aria-hidden="true"><i className={"bi bi-"+app.icon}/></span>
  <div className="android-app-download-copy">
   <strong>{app.name}</strong>
   <small>{apk?`Version ${apk.version} · Build ${String(apk.buildCode).padStart(4,"0")} · Android`:"ยังไม่พบไฟล์ APK ที่พร้อมดาวน์โหลด"}</small>
  </div>
  {apk?<a className="btn btn-primary" href={apk.path} download={apk.path.split("/").pop()} type="application/vnd.android.package-archive"><i className="bi bi-download" aria-hidden="true"/> ดาวน์โหลด APK</a>:<button className="btn btn-primary" type="button" disabled><i className="bi bi-download" aria-hidden="true"/> ดาวน์โหลด APK</button>}
 </div>;
}
export function AndroidAppDownloads(){
 return <div className="android-app-downloads"><AndroidAppDownload kind="connect"/><AndroidAppDownload kind="notify"/></div>;
}
