"use strict";
// Shared central account validation, not device consent or bank verification.
// Stored profile shape is receiptReceiver { revision, receiver: {...} }.
const bankCodes=Object.freeze({"01002":"bbl","01004":"kbank","01006":"ktb","01014":"scb","01022":"cimb","01025":"krungsri","01030":"gsb","01034":"baac"});
function readCentralReceiver(config){
 const r=config?.receiver;
 if(!r||typeof r!=="object"||Array.isArray(r)||!Number.isSafeInteger(config.revision)||config.revision<1)return null;
 const accountType=typeof r.accountType==="string"?r.accountType:"";
 const bankCode=Object.hasOwn(bankCodes,accountType)?bankCodes[accountType]:"";
 const accountNumber=typeof r.accountNumber==="string"?r.accountNumber.replace(/[ -]/g,""):"";
 const accountName=String(r.accountNameTH||r.accountNameEN||"").trim();
 if(!bankCode||!/^\d{8,20}$/.test(accountNumber)||!accountName||accountName.length>180||/[\u0000-\u001f<>]/.test(accountName))return null;
 const promptPayType=typeof r.promptPayType==="string"?r.promptPayType:"";
 const promptPayId=typeof r.promptPayId==="string"?r.promptPayId:"";
 const promptPayReady=(promptPayType==="phone"&&/^0[0-9]{9}$/.test(promptPayId))||
  (promptPayType==="citizen"&&/^[0-9]{13}$/.test(promptPayId));
 return {revision:config.revision,accountType,bankCode,accountNumber,accountName,promptPayType,promptPayId,promptPayReady};
}
module.exports={readCentralReceiver};
