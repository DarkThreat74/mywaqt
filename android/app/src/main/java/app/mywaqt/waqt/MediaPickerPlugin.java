package app.mywaqt.waqt;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * MediaPicker — native photo picker for the APK.
 *
 * The WebView's <input type=file> goes through WebChromeClient.onShowFileChooser,
 * which hands back whatever URI the OEM picker resolved — Google Photos and
 * Messages-saved images return provider URIs whose temporary read grant or
 * mime the WebView mangles, so the File it synthesizes can arrive empty or
 * undecodable ("the photo doesn't load"). ACTION_PICK on the images provider
 * needs no storage permission and returns a URI we read OURSELVES, decode,
 * honor EXIF rotation, and re-encode — the web layer always gets a clean
 * JPEG/PNG/WebP blob regardless of where the photo came from.
 */
@CapacitorPlugin(name = "MediaPicker")
public class MediaPickerPlugin extends Plugin {

    private static final int MAX_DIM = 4096;
    private static final int MAX_BYTES = 24 * 1024 * 1024;

    @PluginMethod
    public void pickImage(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_PICK,
                android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
        // Same OEM gap as the contacts picker — MediaStore ACTION_PICK isn't
        // guaranteed on every ROM; GET_CONTENT with an image mime is the
        // universally-resolved fallback.
        if (intent.resolveActivity(getContext().getPackageManager()) == null) {
            intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType("image/*");
            intent.addCategory(Intent.CATEGORY_OPENABLE);
        }
        try {
            startActivityForResult(call, intent, "handleImagePicked");
        } catch (Exception e) {
            call.reject("No photo picker on this device");
        }
    }

    @ActivityCallback
    private void handleImagePicked(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        Intent data = result.getData();
        Uri uri = (result.getResultCode() == Activity.RESULT_OK && data != null)
                ? data.getData() : null;
        if (uri == null) { call.resolve(out); return; } // cancelled

        try {
            ContentResolver cr = getContext().getContentResolver();
            String mime = cr.getType(uri);
            byte[] raw = readAll(cr, uri);
            if (raw == null) { call.reject("Couldn't read that photo"); return; }

            int rotation = exifRotation(cr, uri);
            Bitmap bmp = decodeBounded(raw);
            if (bmp == null) { call.reject("Couldn't decode that photo"); return; }
            if (rotation != 0) {
                Matrix m = new Matrix();
                m.postRotate(rotation);
                bmp = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
            }
            if (Math.max(bmp.getWidth(), bmp.getHeight()) > MAX_DIM) {
                float s = MAX_DIM / (float) Math.max(bmp.getWidth(), bmp.getHeight());
                bmp = Bitmap.createScaledBitmap(bmp,
                        Math.round(bmp.getWidth() * s), Math.round(bmp.getHeight() * s), true);
            }
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 92, bos);
            out.put("data", android.util.Base64.encodeToString(bos.toByteArray(), android.util.Base64.NO_WRAP));
            out.put("mime", "image/jpeg");
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Couldn't read that photo: " + e.getMessage());
        }
    }

    private byte[] readAll(ContentResolver cr, Uri uri) {
        try (InputStream in = cr.openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n, total = 0;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_BYTES) return null;
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private int exifRotation(ContentResolver cr, Uri uri) {
        try (InputStream in = cr.openInputStream(uri)) {
            if (in == null) return 0;
            int o = new ExifInterface(in).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            if (o == ExifInterface.ORIENTATION_ROTATE_90) return 90;
            if (o == ExifInterface.ORIENTATION_ROTATE_180) return 180;
            if (o == ExifInterface.ORIENTATION_ROTATE_270) return 270;
        } catch (Exception ignored) { }
        return 0;
    }

    private Bitmap decodeBounded(byte[] raw) {
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
        if (opts.outWidth <= 0) return null;
        int sample = 1;
        int max = Math.max(opts.outWidth, opts.outHeight);
        while (max / (sample * 2) > MAX_DIM) sample *= 2;
        BitmapFactory.Options o2 = new BitmapFactory.Options();
        o2.inSampleSize = sample;
        return BitmapFactory.decodeByteArray(raw, 0, raw.length, o2);
    }
}
