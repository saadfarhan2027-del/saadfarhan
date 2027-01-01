package com.shop.smsgateway

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.SmsMessage
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** يستقبل SMS من المرسلين المعتمدين فقط ويرسله موقّعًا إلى النظام — استقبال فقط، لا صرف. */
object Crypto {
    fun hmacSha256Hex(secret: String, text: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }
}

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = context.getSharedPreferences("cfg", Context.MODE_PRIVATE)
        val endpoint = prefs.getString("endpoint", "") ?: ""
        val deviceId = prefs.getString("device_id", "") ?: ""
        val secret = prefs.getString("secret", "") ?: ""
        val senders = (prefs.getString("senders", "") ?: "").split(",").map { it.trim() }.filter { it.isNotEmpty() }
        if (endpoint.isEmpty() || deviceId.isEmpty() || secret.isEmpty() || senders.isEmpty()) return

        val bundle = intent.extras ?: return
        @Suppress("DEPRECATION")
        val msgs = bundle.get("pdus") as? Array<*> ?: return
        val format = bundle.getString("format") ?: "3gpp"
        var sender = ""
        val body = StringBuilder()
        for (pdu in msgs) {
            val bytes = pdu as? ByteArray ?: continue
            val sms = SmsMessage.createFromPdu(bytes, format) ?: continue
            sender = sms.originatingAddress ?: sender
            body.append(sms.messageBody ?: "")
        }
        if (!senders.any { sender.contains(it, ignoreCase = true) }) return
        val text = body.toString()
        if (text.isBlank()) return

        val payload = org.json.JSONObject()
            .put("raw_text", text)
            .put("sender_raw", sender)
            .put("external_id", "")
            .put("device_ts", System.currentTimeMillis())
        val payloadText = payload.toString()
        val signature = Crypto.hmacSha256Hex(secret, payloadText)
        val bodyJson = org.json.JSONObject()
            .put("action", "wallets.receive.device")
            .put("device_id", deviceId)
            .put("payload_text", payloadText)
            .put("signature", signature)
        HttpPoster.post(endpoint, bodyJson.toString()) { ok, msg ->
            Prefs.log(context, "SMS ${if (ok) "أُرسل" else "فشل: $msg"} — ${text.take(40)}")
        }
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Scheduler.scheduleHeartbeat(context)
    }
}
