package app.mywaqt.waqt;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.app.NotificationCompat;

/**
 * Keeps Quran-Tester listening alive when the app is backgrounded and draws
 * the floating "listening" chip over other apps.
 *
 * Why a foreground service: on Android 9+ a backgrounded app loses mic
 * access, and on Android 12+ the WebView's capture simply stops — the OS
 * only honors ongoing mic use from a microphone-type FGS. The service owns
 * no audio itself; the WebView worklet keeps capturing as long as the
 * process stays foreground-priority.
 *
 * The overlay is the user-visible half: a small draggable chip drawn with
 * TYPE_APPLICATION_OVERLAY (needs SYSTEM_ALERT_WINDOW; the plugin refuses to
 * start without it) showing a state dot + "2:255"-style location + the first
 * words of the current ayah. Tapping it returns to the app.
 */
public class ReciteOverlayService extends Service {

    public static final String ACTION_START = "app.mywaqt.waqt.recite.START";
    public static final String ACTION_UPDATE = "app.mywaqt.waqt.recite.UPDATE";
    public static final String ACTION_STOP = "app.mywaqt.waqt.recite.STOP";

    private static final String CHANNEL_ID = "recite_listening";
    private static final int NOTIF_ID = 4301;

    private WindowManager wm;
    private View chip;
    private View dot;
    private TextView title;
    private TextView sub;
    private WindowManager.LayoutParams chipLp;
    private PowerManager.WakeLock wakeLock;
    private String lastText = "Listening";
    private String lastSub = "";
    private String lastState = "ok";
    private float lastLevel = 0f;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            String action = intent != null && intent.getAction() != null ? intent.getAction() : ACTION_START;
            if (ACTION_STOP.equals(action)) {
                stopSelf();
                return START_NOT_STICKY;
            }
            if (ACTION_UPDATE.equals(action)) {
                lastText = intent.getStringExtra("text") != null ? intent.getStringExtra("text") : lastText;
                lastSub = intent.getStringExtra("sub") != null ? intent.getStringExtra("sub") : lastSub;
                lastState = intent.getStringExtra("state") != null ? intent.getStringExtra("state") : lastState;
                if (intent.hasExtra("level")) lastLevel = intent.getFloatExtra("level", 0f);
                paint();
                return START_STICKY;
            }
            // ACTION_START — begin foreground FIRST (Android 12+ kills a
            // service that lingers in background start), then the overlay.
            startForegroundWithType();
            showChip();
        } catch (Throwable t) {
            // Any failure must degrade to "no overlay", never crash the app —
            // this service exists only to decorate an already-working session.
            stopSelf();
        }
        return START_STICKY;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "Quran listening", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Shown while the Quran listener is reciting with you.");
                nm.createNotificationChannel(ch);
            }
        }
    }

    private void startForegroundWithType() {
        Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(
                this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Reciting — following along")
                .setContentText("Tap to return to Waqt")
                .setContentIntent(pi)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            // Android 14: mic FGS needs the declared type AND RECORD_AUDIO
            // already granted. If the grant is missing the call throws —
            // fall back to a plain foreground start (mic may still die in
            // background on 12+, but the app must not crash).
            try {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } catch (Throwable t) {
                try { startForeground(NOTIF_ID, n); } catch (Throwable ignored) {}
            }
        } else if (Build.VERSION.SDK_INT >= 29) {
            try {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } catch (Throwable t) {
                try { startForeground(NOTIF_ID, n); } catch (Throwable ignored) {}
            }
        } else {
            startForeground(NOTIF_ID, n);
        }
        // Partial wake lock: hour-plus recitations shouldn't lose the CPU to
        // doze. Released in onDestroy — scoped to an active session only.
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "waqt:recite");
            wakeLock.acquire();
        } catch (Throwable ignored) {}
    }

    private void showChip() {
        if (chip != null || !Settings.canDrawOverlays(this)) return;
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        chipLp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        chipLp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        chipLp.y = dp(56);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.HORIZONTAL);
        root.setGravity(Gravity.CENTER_VERTICAL);
        int padH = dp(12), padV = dp(7);
        root.setPadding(padH, padV, padH, padV);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.argb(235, 23, 19, 15)); // deep warm ink, matches the orb
        bg.setCornerRadius(dp(18));
        root.setBackground(bg);
        root.setElevation(dp(6));

        dot = new View(this);
        LinearLayout.LayoutParams dpLp = new LinearLayout.LayoutParams(dp(9), dp(9));
        dpLp.rightMargin = dp(7);
        dot.setLayoutParams(dpLp);
        root.addView(dot);

        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        root.addView(texts);
        title = new TextView(this);
        title.setTextColor(Color.WHITE);
        title.setTextSize(13f);
        title.setSingleLine(true);
        texts.addView(title);
        sub = new TextView(this);
        sub.setTextColor(Color.argb(200, 255, 255, 255));
        sub.setTextSize(11f);
        sub.setSingleLine(true);
        texts.addView(sub);

        chip = root;
        attachTouch(root);
        wm.addView(chip, chipLp);
        paint();
    }

    private void attachTouch(View v) {
        v.setOnTouchListener(new View.OnTouchListener() {
            private int startX, startY;
            private float downX, downY;
            private boolean moved;
            @Override
            public boolean onTouch(View view, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = chipLp.x; startY = chipLp.y;
                        downX = e.getRawX(); downY = e.getRawY();
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                        if (!moved && Math.hypot(dx, dy) > dp(6)) moved = true;
                        if (moved) {
                            // Centered horizontally: drag maps to x offset.
                            chipLp.x = startX + (int) dx;
                            chipLp.y = startY + (int) dy;
                            try { wm.updateViewLayout(chip, chipLp); } catch (Throwable ignored) {}
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!moved) {
                            Intent open = new Intent(ReciteOverlayService.this, MainActivity.class)
                                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            try { startActivity(open); } catch (Throwable ignored) {}
                        }
                        return true;
                }
                return false;
            }
        });
    }

    private void paint() {
        if (chip == null) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                title.setText(lastText);
                if (lastSub.isEmpty()) { sub.setVisibility(View.GONE); }
                else { sub.setVisibility(View.VISIBLE); sub.setText(lastSub); }
                int color;
                switch (lastState) {
                    case "alert": color = Color.rgb(216, 79, 61); break;   // flagged — red
                    case "paused": color = Color.rgb(201, 162, 39); break; // paused — amber
                    default: color = Color.rgb(87, 213, 156);              // listening — green
                }
                GradientDrawable d = new GradientDrawable();
                d.setShape(GradientDrawable.OVAL);
                d.setColor(color);
                dot.setBackground(d);
                // Voice-reactive: the dot breathes with the mic level while
                // listening; alert/paused hold steady so state stays legible.
                float scale = "ok".equals(lastState) ? 1f + 0.55f * Math.min(1f, lastLevel) : 1f;
                dot.setScaleX(scale);
                dot.setScaleY(scale);
                dot.setAlpha("ok".equals(lastState) ? 0.75f + 0.25f * Math.min(1f, lastLevel) : 1f);
            } catch (Throwable ignored) {}
        });
    }

    @Override
    public void onDestroy() {
        if (chip != null) {
            try { wm.removeView(chip); } catch (Throwable ignored) {}
            chip = null;
        }
        if (wakeLock != null) {
            try { if (wakeLock.isHeld()) wakeLock.release(); } catch (Throwable ignored) {}
            wakeLock = null;
        }
        super.onDestroy();
    }

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }
}
