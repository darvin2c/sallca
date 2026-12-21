package com.gestoria24.reparto

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    private var phone: Phone? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        phone = Phone(this, flutterEngine.dartExecutor.binaryMessenger).also { it.arrive(intent) }
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        phone?.close()
        phone = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    /**
     * «Atrás» en una pestaña deja la app al fondo: cerrarla apagaría la ubicación y la cola. Con el
     * gesto predictivo Android la cierra sin preguntar si la abrió un enlace: el manifiesto lo apaga.
     */
    override fun popSystemNavigator(): Boolean = moveTaskToBack(true)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        phone?.arrive(intent)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        if (phone?.answered(code) != true) super.onRequestPermissionsResult(code, permissions, results)
    }
}
