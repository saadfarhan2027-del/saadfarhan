package com.shop.smsgateway

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

object Prefs {
    fun log(context: Context, line: String) {
        val p = context.getSharedPreferences("cfg", Context.MODE_PRIVATE)
        val old = p.getString("log", "") ?: ""
        p.edit().putString("log", (line + "\n" + old).take(4000)).apply()
    }
}

object HttpPoster {
    private val client = okhttp3.OkHttpClient.Builder()
        .connectTimeout(java.time.Duration.ofSeconds(20))
        .readTimeout(java.time.Duration.ofSeconds(30))
        .build()

    fun post(url: String, jsonBody: String, cb: (Boolean, String) -> Unit) {
        val req = okhttp3.Request.Builder().url(url)
            .post(okhttp3.RequestBody.create(okhttp3.MediaType.parse("text/plain;charset=utf-8"), jsonBody))
            .build()
        client.newCall(req).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: java.io.IOException) { cb(false, e.message ?: "network") }
            override fun onResponse(call: okhttp3.Call, resp: okhttp3.Response) {
                cb(resp.isSuccessful, resp.body?.string()?.take(200) ?: "")
            }
        })
    }
}

object Scheduler {
    const val REQ = 41
    fun scheduleHeartbeat(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, HeartbeatReceiver::class.java)
        val pi = PendingIntent.getBroadcast(context, REQ, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val interval = 15 * 60 * 1000L
        am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP,
            android.os.SystemClock.elapsedRealtime() + interval, interval, pi)
    }
}

class HeartbeatReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val p = context.getSharedPreferences("cfg", Context.MODE_PRIVATE)
        val endpoint = p.getString("endpoint", "") ?: return
        val deviceId = p.getString("device_id", "") ?: return
        val secret = p.getString("secret", "") ?: return
        val sig = Crypto.hmacSha256Hex(secret, "hb")
        val body = org.json.JSONObject()
            .put("action", "wallets.deviceHeartbeat")
            .put("device_id", deviceId)
            .put("signature", sig)
        HttpPoster.post(endpoint, body.toString()) { ok, msg ->
            Prefs.log(context, "نبضة ${if (ok) "أُرسلت" else "فشلت: $msg"}")
        }
    }
}

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val p = getSharedPreferences("cfg", Context.MODE_PRIVATE)

        val url = EditText(this).apply { hint = "رابط النظام …/exec"; setText(p.getString("endpoint", "")) }
        val devId = EditText(this).apply { hint = "device_id"; setText(p.getString("device_id", "")) }
        val secret = EditText(this).apply { hint = "سر الجهاز (مرة واحدة)"; setText(p.getString("secret", "")) }
        val senders = EditText(this).apply { hint = "المرسلون المعتمدون مفصولين بفواصل"; setText(p.getString("senders", "")) }
        val save = Button(this).apply { text = "حفظ وتفعيل النبضة" }
        val hb = Button(this).apply { text = "نبضة الآن" }
        val logView = TextView(this).apply { text = p.getString("log", "السجل:") }

        save.setOnClickListener {
            p.edit()
                .putString("endpoint", url.text.toString().trim())
                .putString("device_id", devId.text.toString().trim())
                .putString("secret", secret.text.toString().trim())
                .putString("senders", senders.text.toString())
                .apply()
            Scheduler.scheduleHeartbeat(this)
            Toast.makeText(this, "حُفظ — النبضة كل 15 دقيقة", Toast.LENGTH_SHORT).show()
        }
        hb.setOnClickListener {
            HeartbeatReceiver().onReceive(this, Intent())
        }

        val needed = arrayOf(Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS, Manifest.permission.READ_PHONE_STATE)
        val missing = needed.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing, 7)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(40, 60, 40, 40)
            addView(url); addView(devId); addView(secret); addView(senders)
            addView(save); addView(hb); addView(logView)
        }
        setContentView(layout)
        Scheduler.scheduleHeartbeat(this)
    }
}
