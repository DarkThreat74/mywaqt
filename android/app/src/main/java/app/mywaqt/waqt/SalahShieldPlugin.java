package app.mywaqt.waqt;

import android.app.Activity;
import android.app.AppOpsManager;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * SalahShield — bridge between the web layer and the native blocking side.
 *
 * The web app owns the schedule (prayer windows + marked state, read from
 * Dexie) and pushes it into SharedPreferences via syncSchedule(). The
 * accessibility service reads those prefs on every foreground-app event —
 * so blocking works fully offline and needs no timers.
 *
 * Permission model (all verified live, none grantable programmatically):
 *   accessibility — required: detects foreground apps + draws the overlay
 *   usageAccess   — per-app screen-time stats (future feature)
 *   battery       — exempt from Doze/OEM killers so the service stays bound
 *   notifications — optional polish
 *   overlay       — SYSTEM_ALERT_WINDOW; NOT required by our design
 *                   (TYPE_ACCESSIBILITY_OVERLAY is drawn by the service
 *                   itself) but reported for completeness.
 */
@CapacitorPlugin(name = "SalahShield")
public class SalahShieldPlugin extends Plugin {

    static final String PREFS = "salah_shield";

    /**
     * Whether native push can actually register. Capacitor's
     * PushNotifications.register() calls FirebaseMessaging.getInstance()
     * unconditionally — without google-services.json there is no default
     * FirebaseApp, so it throws IllegalStateException, which the bridge
     * rethrows as RuntimeException on a Handler thread = process death.
     * JS must check this BEFORE calling register(). Reflection keeps the
     * Firebase import optional so the app still builds if the firebase
     * dependency is ever dropped entirely.
     */
    @PluginMethod
    public void pushReady(PluginCall call) {
        boolean ready = false;
        try {
            Class<?> firebaseApp = Class.forName("com.google.firebase.FirebaseApp");
            java.lang.reflect.Method getApps = firebaseApp.getMethod("getApps", Context.class);
            java.util.List<?> apps = (java.util.List<?>) getApps.invoke(null, getContext());
            ready = apps != null && !apps.isEmpty();
        } catch (Throwable ignored) {
            // Firebase classes absent or uninitialized → push cannot work.
        }
        JSObject out = new JSObject();
        out.put("ready", ready);
        call.resolve(out);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject out = new JSObject();
        out.put("accessibility", isAccessibilityEnabled(ctx));
        out.put("restrictedAllowed", isRestrictedAllowed(ctx));
        out.put("usageAccess", hasUsageAccess(ctx));
        out.put("battery", isBatteryExempt(ctx));
        out.put("notifications", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        out.put("overlay", Settings.canDrawOverlays(ctx));
        call.resolve(out);
    }

    @PluginMethod
    public void openPermissionSettings(PluginCall call) {
        String key = call.getString("key", "");
        Context ctx = getContext();
        Intent i;
        switch (key) {
            case "accessibility": {
                // Deep-link straight to THIS service's accessibility page
                // (Android 12+); older builds ignore the extras and land on
                // the generic Installed-services list instead.
                // Hidden API constants — literal strings are intentional.
                i = new Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS");
                ComponentName cn = new ComponentName(ctx, ShieldAccessibilityService.class);
                i.putExtra("android.provider.extra.ACCESSIBILITY_COMPONENT_NAME", cn.flattenToString());
                i.putExtra("android.settings.EXTRA_ACCESSIBILITY_COMPONENT_NAME", cn.flattenToString());
                if (ctx.getPackageManager().resolveActivity(i, 0) == null) {
                    i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                }
                break;
            }
            case "restrictedAccess":
                // Android 13+ sideloaded apps gate accessibility behind
                // App info → ⋮ → "Allow restricted settings". There is no
                // API to open that menu item — the app-info page is the
                // closest reachable surface.
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName()));
                break;
            case "usageAccess":
                i = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName()));
                if (ctx.getPackageManager().resolveActivity(i, 0) == null) {
                    i = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                    if (ctx.getPackageManager().resolveActivity(i, 0) == null) {
                        i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:" + ctx.getPackageName()));
                    }
                }
                break;
            case "overlay":
                i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + ctx.getPackageName()));
                break;
            case "battery":
                // The direct exemption intent requires a restricted
                // REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission. Open the
                // system list instead so this action cannot throw or trigger
                // a Play-policy issue.
                i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                break;
            case "notifications":
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
                break;
            default:
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName()));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            // Prefer the foreground Activity — a bare application context
            // with NEW_TASK is blocked on some OEM builds (MIUI, One UI),
            // which is how "Grant" silently opened nothing.
            Activity act = getActivity();
            if (act != null) act.startActivity(i); else ctx.startActivity(i);
            call.resolve();
        } catch (Exception e) {
            // Last resort: the root Settings screen always exists — resolving
            // on this keeps the web flow's "finish in settings" state honest.
            try {
                Intent fb = new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                Activity act = getActivity();
                if (act != null) act.startActivity(fb); else ctx.startActivity(fb);
                call.resolve();
            } catch (Exception e2) {
                call.reject("Couldn't open settings", e);
            }
        }
    }

    /**
     * The web layer's pushed schedule. Body:
     *   { enabled, blockedApps: [...], windows: [{name, startMs, endMs, marked}] }
     * Windows carry absolute epoch milliseconds — no date guard or minute
     * math native-side, so post-midnight Isha, travel timezones, and
     * multi-day schedules all just work. Once every window has ended the
     * schedule is inert: stale data can never block.
     */
    @PluginMethod
    public void syncSchedule(PluginCall call) {
        JSObject data = call.getData();
        if (data == null) { call.reject("No data"); return; }
        SharedPreferences.Editor edit = getContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("schedule", data.toString());
        // The service reads blocked_apps as a StringSet — sync it so custom
        // app lists actually take effect instead of silently falling back
        // to the built-in defaults.
        try {
            org.json.JSONArray apps = data.optJSONArray("blockedApps");
            if (apps != null) {
                java.util.Set<String> set = new java.util.HashSet<>();
                for (int i = 0; i < apps.length(); i++) set.add(apps.optString(i));
                edit.putStringSet("blocked_apps", set);
            }
        } catch (Exception ignored) {}
        // Counted-apps picker — same StringSet override the service uses
        // for blocked_apps. Absent = built-in feed list.
        try {
            org.json.JSONArray counted = data.optJSONArray("countedApps");
            if (counted != null) {
                java.util.Set<String> set = new java.util.HashSet<>();
                for (int i = 0; i < counted.length(); i++) set.add(counted.optString(i));
                edit.putStringSet("counted_apps", set);
            }
        } catch (Exception ignored) {}
        if (data.has("scrollCounter")) {
            edit.putBoolean("scroll_counter", data.optBoolean("scrollCounter", true));
        }
        // Floating pill visibility + the app's skin — the pill is painted
        // natively, so the web layer pushes which theme to draw.
        if (data.has("scrollPill")) {
            edit.putBoolean("counter_pill", data.optBoolean("scrollPill", true));
        }
        if (data.has("theme")) {
            String th = data.optString("theme", "classic");
            edit.putString("counter_skin", "sketchbook".equals(th) ? "sketchbook" : "classic");
        }
        edit.apply();
        call.resolve();
    }

    /**
     * Local scroll-counter stats — today + last 14 days of archived days.
     * {today: {date,total,apps:{pkg:n},sec:{pkg:s}}, history: {date:{…}}}
     * Everything stays on-device; the web layer only reads SharedPreferences.
     */
    @PluginMethod
    public void getScrollStats(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSObject out = new JSObject();
        String todayRaw = p.getString("scroll_today", null);
        boolean usageGranted = ShieldAccessibilityService.hasUsageAccess(ctx);
        if (usageGranted) {
            // Merge a fresh UsageStats replay on read — covers windows where
            // the accessibility service was dead and couldn't meter app time.
            try {
                java.util.Map<String, Long> fg = ShieldAccessibilityService.appForegroundToday(ctx);
                if (!fg.isEmpty() && todayRaw != null) {
                    JSONObject day = new JSONObject(todayRaw);
                    JSONObject as = day.optJSONObject("appSec");
                    if (as == null) { as = new JSONObject(); day.put("appSec", as); }
                    for (java.util.Map.Entry<String, Long> en : fg.entrySet()) {
                        as.put(en.getKey(), Math.max(as.optLong(en.getKey()), en.getValue()));
                    }
                    todayRaw = day.toString();
                }
            } catch (Exception ignored) {}
        }
        out.put("today", todayRaw);
        out.put("history", p.getString("scroll_history", "{}"));
        out.put("enabled", p.getBoolean("scroll_counter", true));
        out.put("usageAccess", usageGranted);
        out.put("deviceName", android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL);
        call.resolve(out);
    }

    /** Whether Usage access (PACKAGE_USAGE_STATS) is granted. */
    @PluginMethod
    public void hasUsageAccess(PluginCall call) {
        JSObject out = new JSObject();
        out.put("granted", ShieldAccessibilityService.hasUsageAccess(getContext()));
        call.resolve(out);
    }

    /** Deep-links to Android's Usage access screen — app-open time ground truth. */
    @PluginMethod
    public void requestUsageAccess(PluginCall call) {
        Context ctx = getContext();
        // OEM-graded fallback chain. The package: URI lands on this app's row
        // where honored (MIUI, One UI); some builds (nubia RedMagic) expose no
        // usage-access screen at all — the app-info page is the next closest
        // surface, then root Settings. resolveActivity() gates each hop so a
        // missing activity can't throw or silently no-op.
        Intent[] chain = {
            new Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS, Uri.parse("package:" + ctx.getPackageName())),
            new Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS),
            new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName())),
            new Intent(Settings.ACTION_SETTINGS),
        };
        String[] names = { "usage-access", "usage-access-list", "app-info", "settings" };
        Activity act = getActivity();
        for (int k = 0; k < chain.length; k++) {
            Intent i = chain[k].addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (ctx.getPackageManager().resolveActivity(i, 0) == null) continue;
            try {
                if (act != null) act.startActivity(i); else ctx.startActivity(i);
                call.resolve(new JSObject().put("opened", names[k]));
                return;
            } catch (Exception ignored) { /* try the next hop */ }
        }
        call.reject("No settings screen available on this device");
    }

    /** The overlay's "Open Waqt" button launches the app with a
     *  shield_prayer extra. The web layer calls this once on resume to
     *  learn which prayer sent the user — returns null when there wasn't
     *  one, and clears it so it's consumed exactly once. */
    @PluginMethod
    public void consumeLaunchPrayer(PluginCall call) {
        JSObject out = new JSObject();
        try {
            Intent i = getActivity() != null ? getActivity().getIntent() : null;
            String prayer = i != null ? i.getStringExtra("shield_prayer") : null;
            if (prayer != null) i.removeExtra("shield_prayer");
            out.put("prayer", prayer);
        } catch (Exception e) {
            out.put("prayer", (String) null);
        }
        call.resolve(out);
    }

    /** Instant release — called the moment a prayer is marked so the overlay
     *  drops without waiting for the next schedule sync. */
    @PluginMethod
    public void markPrayed(PluginCall call) {
        String prayer = call.getString("prayer", "");
        Context ctx = getContext();
        String raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString("schedule", null);
        try {
            if (raw != null && !prayer.isEmpty()) {
                JSONObject schedule = new JSONObject(raw);
                org.json.JSONArray windows = schedule.optJSONArray("windows");
                if (windows != null) {
                    for (int i = 0; i < windows.length(); i++) {
                        JSONObject w = windows.optJSONObject(i);
                        if (w != null && prayer.equals(w.optString("name"))) {
                            w.put("marked", true);
                        }
                    }
                    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                            .edit().putString("schedule", schedule.toString()).apply();
                }
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    // ── Contacts picker ──
    // navigator.contacts doesn't exist inside the Capacitor WebView, so the
    // Friends "Import"/"Connect to contacts" buttons bridge here. ACTION_PICK
    // needs no READ_CONTACTS permission — the system picker grants temporary
    // access to whatever the user picks.

    @PluginMethod
    public void pickContacts(PluginCall call) {
        // Phone-directory pick, not Contacts.CONTENT_URI: the returned URI is
        // a data/phones row carrying name + number directly, so no second
        // lookup is needed under the temporary read grant.
        Intent intent = new Intent(Intent.ACTION_PICK,
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        // "Connect to contacts" is a single pick; import is multi — honor the flag.
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, call.getBoolean("multiple", true));
        PackageManager pm = getContext().getPackageManager();
        // Some OEMs (Samsung One UI contacts, AOSP-less ROMs) don't resolve a
        // picker for the data/phones URI — the plain contacts URI still does,
        // and readContact() already handles that fallback shape.
        if (intent.resolveActivity(pm) == null) {
            intent = new Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI);
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, call.getBoolean("multiple", true));
        }
        try {
            startActivityForResult(call, intent, "handleContactsPicked");
        } catch (Exception e) {
            call.reject("No contacts app on this device");
        }
    }

    @ActivityCallback
    private void handleContactsPicked(PluginCall call, ActivityResult result) {
        JSArray out = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ContentResolver cr = getContext().getContentResolver();
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount() && i < 50; i++) {
                    out.put(readContact(cr, clip.getItemAt(i).getUri()));
                }
            } else if (data.getData() != null) {
                out.put(readContact(cr, data.getData()));
            }
        }
        call.resolve(new JSObject().put("contacts", out));
    }

    /** Reads a picked phone-row URI directly — projection returns
     *  DISPLAY_NAME, NUMBER and the owning CONTACT_ID for the photo lookup. */
    private JSObject readContact(ContentResolver cr, Uri uri) {
        JSObject c = new JSObject();
        long id = -1;
        try (Cursor cur = cr.query(uri,
                new String[]{
                        ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                        ContactsContract.CommonDataKinds.Phone.NUMBER},
                null, null, null)) {
            if (cur != null && cur.moveToFirst()) {
                id = cur.getLong(0);
                c.put("name", cur.getString(1));
                c.put("phone", cur.getString(2));
            }
        } catch (Exception ignored) {}
        if (id < 0) {
            // Some pickers return a bare contacts URI instead of a data/phones
            // row — fall back to the contact projection, then Phone lookup.
            try (Cursor cur = cr.query(uri,
                    new String[]{ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME},
                    null, null, null)) {
                if (cur != null && cur.moveToFirst()) {
                    id = cur.getLong(0);
                    c.put("name", cur.getString(1));
                }
            } catch (Exception ignored) {}
            if (id >= 0) {
                try (Cursor p = cr.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                        new String[]{ContactsContract.CommonDataKinds.Phone.NUMBER},
                        ContactsContract.CommonDataKinds.Phone.CONTACT_ID + "=?",
                        new String[]{String.valueOf(id)}, null)) {
                    if (p != null && p.moveToFirst()) c.put("phone", p.getString(0));
                } catch (Exception ignored) {}
            }
        }
        if (id >= 0) {
            try {
                java.io.InputStream in = ContactsContract.Contacts.openContactPhotoInputStream(cr,
                        Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_URI, String.valueOf(id)));
            if (in != null) {
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
                in.close();
                // openContactPhotoInputStream returns whatever the provider
                // stored — often PNG. Sniff the magic bytes so the data URI's
                // mime isn't a lie.
                byte[] photo = bos.toByteArray();
                String mime = (photo.length > 8
                        && photo[0] == (byte) 0x89 && photo[1] == 0x50 && photo[2] == 0x4E && photo[3] == 0x47)
                        ? "image/png" : "image/jpeg";
                c.put("photo", "data:" + mime + ";base64," + Base64.encodeToString(photo, Base64.NO_WRAP));
            }
            } catch (Exception ignored) {}
        }
        return c;
    }

    // ── Grant checks ──

    private boolean isAccessibilityEnabled(Context ctx) {
        String expected = ctx.getPackageName() + "/" + ShieldAccessibilityService.class.getName();
        String enabled = Settings.Secure.getString(
                ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (TextUtils.isEmpty(enabled)) return false;
        for (String svc : enabled.split(":")) {
            if (svc.equalsIgnoreCase(expected)) return true;
        }
        return false;
    }

    /** True when the user has tapped App info → ⋮ → "Allow restricted
     *  settings" — or when the restriction doesn't exist (pre-13 or an
     *  app-store install). Drives the two-step Grant flow web-side. */
    private boolean isRestrictedAllowed(Context ctx) {
        if (Build.VERSION.SDK_INT < 33) return true;
        try {
            AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            ApplicationInfo info = ctx.getApplicationInfo();
            int mode = ops.unsafeCheckOpNoThrow("android:access_restricted_settings",
                    info.uid, info.packageName);
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            // Can't read the op — assume unrestricted so the flow skips
            // step 1 rather than trapping the user on a screen that may
            // not need it.
            return true;
        }
    }

    private boolean hasUsageAccess(Context ctx) {
        try {
            AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            ApplicationInfo info = ctx.getApplicationInfo();
            int mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                    info.uid, info.packageName);
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isBatteryExempt(Context ctx) {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }
}
