package com.lukkaja.companion;

import org.junit.Test;
import static org.junit.Assert.*;

/** Local synthetic negative tests; no notification listener or network. */
public class CompanionParserPrivacyTest {
    private static String validBody() {
        String date=new java.text.SimpleDateFormat("dd/MM/yyyy HH:mm",java.util.Locale.US) {{
            setTimeZone(java.util.TimeZone.getTimeZone("Asia/Bangkok"));
        }}.format(new java.util.Date());
        return "รายการเงินเข้า 12.00 บาท เข้าบัญชี X-0000 วันที่ "+date;
    }
    @Test public void rejectsSensitiveOrOutgoingTitleEvenIfBodyLooksIncoming() {
        for(String title:new String[]{"OTP","รหัสยืนยัน","รายการเงินออก","verification code"}) {
            assertNull(CompanionParser.parseForSelection("com.scb.phone",title,validBody(),
                System.currentTimeMillis(),"bank","scb"));
        }
    }
    @Test public void rejectsSensitiveBody() {
        assertNull(CompanionParser.parseForSelection("com.scb.phone","แจ้งเตือน",validBody()+" OTP",
            System.currentTimeMillis(),"bank","scb"));
    }
    @Test public void invalidExplicitDateMustNotFallBackToObservedOnly() {
        assertNull(CompanionParser.parseObservedOnlyForSelection(CompanionParser.LINE_PACKAGE,
            "SCB Connect","รายการเงินเข้า 12.00 บาท เข้าบัญชี X-0000 วันที่ 31/02/2026 12:00",
            System.currentTimeMillis(),"line","scb",""));
    }
}
