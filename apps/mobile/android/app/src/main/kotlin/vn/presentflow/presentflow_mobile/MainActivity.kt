package vn.presentflow.presentflow_mobile

import android.app.Activity
import android.content.Intent
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream

class MainActivity : FlutterActivity() {
    private val requestId = 7207
    private val maxBytes = 20 * 1024 * 1024
    private var pending: MethodChannel.Result? = null
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vn.presentflow/pptx_picker").setMethodCallHandler { call, result ->
            if (call.method != "pickPptx") { result.notImplemented(); return@setMethodCallHandler }
            if (pending != null) { result.error("PICKER_UNAVAILABLE", null, null); return@setMethodCallHandler }
            pending = result
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            try { startActivityForResult(intent, requestId) }
            catch (_: Exception) { pending = null; result.error("PICKER_UNAVAILABLE", null, null) }
        }
    }
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != requestId) return
        val result = pending ?: return
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            pending = null; result.success(null); return
        }
        // Read only the URI selected by the OS, no persisted permission or path.
        Thread {
            var code: String? = null
            var bytes: ByteArray? = null
            try {
                if (uri.scheme != "content") throw IllegalArgumentException()
                val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                    if (!cursor.moveToFirst()) throw IllegalArgumentException()
                    val index = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (index >= 0 && !cursor.isNull(index) && cursor.getLong(index) > maxBytes) throw SizeLimit()
                    cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME))
                } ?: throw IllegalArgumentException()
                if (!name.endsWith(".pptx", ignoreCase = true)) throw IllegalArgumentException()
                val selected = contentResolver.openInputStream(uri)?.use { stream ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(65536)
                    while (true) {
                        val n = stream.read(buf)
                        if (n < 0) break
                        if (out.size() + n > maxBytes) throw SizeLimit()
                        out.write(buf, 0, n)
                    }
                    out.toByteArray()
                } ?: throw IllegalArgumentException()
                if (selected.isEmpty()) throw IllegalArgumentException()
                bytes = selected
            } catch (_: SizeLimit) { code = "PAYLOAD_TOO_LARGE" }
            catch (_: Exception) { code = "INVALID_INPUT" }
            runOnUiThread {
                if (pending === result) {
                    pending = null
                    if (code != null) result.error(code!!, null, null) else result.success(bytes)
                }
            }
        }.start()
    }
    private class SizeLimit : Exception()
    override fun onDestroy() {
        pending?.error("PICKER_UNAVAILABLE", null, null)
        pending = null
        super.onDestroy()
    }
}
