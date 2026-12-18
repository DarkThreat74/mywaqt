package app.mywaqt.waqt;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * JS-facing control for ReciteOverlayService. The web session layer calls
 * start() when listening begins (inside the tap gesture — while-in-use rules
 * mean a microphone-type FGS can only launch while the app is foreground),
 * update() as the tracked ayah moves, and stop() when the session ends.
 *
 * Overlay drawing needs SYSTEM_ALERT_WINDOW ("display over other apps") —
 * a special access grant, not a runtime permission. Without it the service
 * still runs foreground (keeps the mic alive) but draws nothing.
 */
@CapacitorPlugin(name = "ReciteOverlay")
public class ReciteOverlayPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, ReciteOverlayService.class)
                .setAction(ReciteOverlayService.ACTION_START);
        JSObject out = new JSObject();
        out.put("overlay", Settings.canDrawOverlays(ctx));
        try {
            ContextCompat.startForegroundService(ctx, i);
            out.put("started", true);
        } catch (Throwable t) {
            out.put("started", false);
        }
        call.resolve(out);
    }

    @PluginMethod
    public void update(PluginCall call) {
        Intent i = new Intent(getContext(), ReciteOverlayService.class)
                .setAction(ReciteOverlayService.ACTION_UPDATE);
        if (call.getString("text") != null) i.putExtra("text", call.getString("text"));
        if (call.getString("sub") != null) i.putExtra("sub", call.getString("sub"));
        if (call.getString("state") != null) i.putExtra("state", call.getString("state"));
        Double level = call.getDouble("level");
        if (level != null) i.putExtra("level", level.floatValue());
        try { getContext().startService(i); } catch (Throwable ignored) {}
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().startService(
                    new Intent(getContext(), ReciteOverlayService.class)
                            .setAction(ReciteOverlayService.ACTION_STOP));
        } catch (Throwable ignored) {}
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void hasOverlayPermission(PluginCall call) {
        JSObject out = new JSObject();
        out.put("granted", Settings.canDrawOverlays(getContext()));
        call.resolve(out);
    }

    /** Opens the system "display over other apps" page — the grant cannot be
     *  requested programmatically. JS re-checks hasOverlayPermission on
     *  resume. */
    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Throwable ignored) {}
        call.resolve(new JSObject());
    }
}
