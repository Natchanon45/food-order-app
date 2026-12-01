package com.lukkaja.companion;

import android.content.Context;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONObject;
import java.util.UUID;

/** Fixed, manually initiated synthetic probe. No external message inputs. */
final class HelloWorldProbe extends SQLiteOpenHelper {
    static final String MESSAGE = "hello world";
    private static final String DB = "hello_world_probe.db";
    HelloWorldProbe(Context context) { super(context.getApplicationContext(), DB, null, 1); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE probe (slot INTEGER PRIMARY KEY CHECK(slot=1), test_id TEXT NOT NULL, message TEXT NOT NULL CHECK(message='hello world'), sent INTEGER NOT NULL CHECK(sent IN (0,1)))");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Unsupported probe schema");
    }
    JSONObject prepare() throws Exception {
        SQLiteDatabase db=getWritableDatabase();
        db.beginTransaction();
        try {
            String id=null;
            try(Cursor c=db.rawQuery("SELECT test_id FROM probe WHERE slot=1 AND sent=0",null)){
                if(c.moveToFirst())id=c.getString(0);
            }
            if(id==null){
                id=UUID.randomUUID().toString();
                ContentValues values=new ContentValues();
                values.put("slot",1);values.put("test_id",id);values.put("message",MESSAGE);values.put("sent",0);
                if(db.insertWithOnConflict("probe",null,values,SQLiteDatabase.CONFLICT_REPLACE)<0)
                    throw new IllegalStateException("Probe save failed");
            }
            JSONObject payload;
            try(Cursor c=db.rawQuery("SELECT test_id,message FROM probe WHERE slot=1 AND sent=0",null)){
                if(!c.moveToFirst()||!id.equals(c.getString(0))||!MESSAGE.equals(c.getString(1)))
                    throw new IllegalStateException("Probe readback failed");
                payload=new JSONObject().put("testId",c.getString(0)).put("message",c.getString(1));
            }
            db.setTransactionSuccessful();
            return payload;
        } finally {db.endTransaction();}
    }
    void acknowledge(String id){
        ContentValues values=new ContentValues(); values.put("sent",1);
        if(getWritableDatabase().update("probe",values,"slot=1 AND test_id=?",new String[]{id})!=1)
            throw new IllegalStateException("Probe acknowledgement failed");
    }
    static boolean clear(Context context){
        return !context.getDatabasePath(DB).exists()||context.deleteDatabase(DB);
    }
}
