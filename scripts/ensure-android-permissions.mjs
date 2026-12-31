import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const cwd = process.cwd();
const args = process.argv.slice(2);
const prepareAssetsOnly = args.includes('--prepare-assets');

function getArgValue(flag) {
  const prefix = `${flag}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const tenantSlug = (
  process.env.TENANT_SLUG ||
  getArgValue('--tenant-slug') ||
  ''
)
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9_-]/g, '');

const logoUrl = (
  process.env.ICON_URL ||
  process.env.TENANT_LOGO_URL ||
  getArgValue('--icon-url') ||
  getArgValue('--logo-url') ||
  ''
).trim();

const customAppName = (
  process.env.APP_NAME ||
  getArgValue('--app-name') ||
  ''
).trim();

const customAppId = (
  process.env.PACKAGE_ID ||
  process.env.APP_ID ||
  getArgValue('--package-id') ||
  getArgValue('--app-id') ||
  ''
).trim();

const capacitorConfigPath = path.join(cwd, 'capacitor.config.json');
let capacitorConfig = {};
if (fs.existsSync(capacitorConfigPath)) {
  try {
    capacitorConfig = JSON.parse(fs.readFileSync(capacitorConfigPath, 'utf8'));
  } catch {
    capacitorConfig = {};
  }
}

const effectiveAppName = customAppName || capacitorConfig.appName || '';
const effectiveAppId = customAppId || capacitorConfig.appId || '';

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function generate512Png(sourcePath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  // Prefer Python Pillow (supports PNG/JPG/WebP + exact 512x512 RGBA PNG output)
  if (commandExists('python3')) {
    try {
      const pyScript = `
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
img = Image.open(src).convert("RGBA")
canvas = Image.new("RGBA", (512, 512), (255, 255, 255, 0))
img.thumbnail((512, 512), Image.Resampling.LANCZOS)
x = (512 - img.width) // 2
y = (512 - img.height) // 2
canvas.paste(img, (x, y), img)
canvas.save(dst, "PNG")
`;
      execFileSync('python3', ['-c', pyScript, sourcePath, destPath], {
        stdio: 'pipe',
      });
      console.log(
        `[ensure-android-permissions] Generated 512x512 Play Store PNG via Pillow: ${path.relative(cwd, destPath)}`
      );
      return true;
    } catch {
      // Fallback to ImageMagick
    }
  }

  // Fallback to ImageMagick convert/magick
  for (const bin of ['magick', 'convert']) {
    if (commandExists(bin)) {
      try {
        execFileSync(
          bin,
          [
            sourcePath,
            '-background',
            'none',
            '-gravity',
            'center',
            '-resize',
            '512x512',
            '-extent',
            '512x512',
            `PNG32:${destPath}`,
          ],
          { stdio: 'pipe' }
        );
        console.log(
          `[ensure-android-permissions] Generated 512x512 Play Store PNG via ${bin}: ${path.relative(cwd, destPath)}`
        );
        return true;
      } catch {
        // Try next tool
      }
    }
  }

  // Last resort copy
  fs.copyFileSync(sourcePath, destPath);
  console.log(
    `[ensure-android-permissions] Copied icon to ${path.relative(cwd, destPath)} (install Pillow or ImageMagick for auto-resize to 512x512).`
  );
  return false;
}

function generateSplashPng(sourcePath, destPath, bgHex = '#FFFFFF') {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const size = 2732;
  const iconMax = Math.round(size * 0.34);

  if (commandExists('python3')) {
    try {
      const pyScript = `
import sys
from PIL import Image
src, dst, bg_hex = sys.argv[1], sys.argv[2], sys.argv[3].lstrip('#')
bg_rgb = tuple(int(bg_hex[i:i+2], 16) for i in (0, 2, 4))
canvas = Image.new("RGBA", (${size}, ${size}), bg_rgb + (255,))
img = Image.open(src).convert("RGBA")
img.thumbnail((${iconMax}, ${iconMax}), Image.Resampling.LANCZOS)
x = (${size} - img.width) // 2
y = (${size} - img.height) // 2
canvas.paste(img, (x, y), img)
canvas.convert("RGB").save(dst, "PNG")
`;
      execFileSync('python3', ['-c', pyScript, sourcePath, destPath, bgHex], {
        stdio: 'pipe',
      });
      console.log(
        `[ensure-android-permissions] Generated ${size}x${size} splash (${bgHex}) via Pillow: ${path.relative(cwd, destPath)}`
      );
      return true;
    } catch {
      // Fallback to ImageMagick
    }
  }

  for (const bin of ['magick', 'convert']) {
    if (commandExists(bin)) {
      try {
        execFileSync(
          bin,
          [
            sourcePath,
            '-resize',
            `${iconMax}x${iconMax}`,
            '-background',
            bgHex,
            '-gravity',
            'center',
            '-extent',
            `${size}x${size}`,
            '-alpha',
            'remove',
            '-alpha',
            'off',
            `PNG24:${destPath}`,
          ],
          { stdio: 'pipe' }
        );
        console.log(
          `[ensure-android-permissions] Generated ${size}x${size} splash (${bgHex}) via ${bin}: ${path.relative(cwd, destPath)}`
        );
        return true;
      } catch {
        // Try next tool
      }
    }
  }

  console.log(
    `[ensure-android-permissions] Skipped splash generation for ${path.relative(cwd, destPath)} (install Pillow or ImageMagick).`
  );
  return false;
}

async function prepareWhiteLabelAssets() {
  const assetsDir = path.join(cwd, 'assets');
  const iconOnlyPath = path.join(assetsDir, 'icon-only.png');
  const iconForegroundPath = path.join(assetsDir, 'icon-foreground.png');
  const splashLightPath = path.join(assetsDir, 'splash.png');
  const splashDarkPath = path.join(assetsDir, 'splash-dark.png');
  const playStoreIconName = tenantSlug
    ? `playstore-icon-512-${tenantSlug}.png`
    : 'playstore-icon-512.png';
  const playStoreIconPath = path.join(assetsDir, playStoreIconName);

  if (logoUrl && /^https?:\/\//i.test(logoUrl)) {
    console.log(`[ensure-android-permissions] Downloading custom tenant icon from: ${logoUrl}`);
    const res = await fetch(logoUrl);
    if (!res.ok) {
      throw new Error(`Failed to download icon_url/logo_url (${res.status} ${res.statusText})`);
    }
    const arrayBuffer = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length < 64) {
      throw new Error('Downloaded icon_url/logo_url file appears empty or invalid.');
    }

    fs.mkdirSync(assetsDir, { recursive: true });
    const tempDownloadPath = path.join(assetsDir, '_downloaded_logo_tmp');
    fs.writeFileSync(tempDownloadPath, buffer);

    // Convert/normalize downloaded logo to 512x512 PNG for Play Store & Capacitor icon sources
    generate512Png(tempDownloadPath, playStoreIconPath);
    fs.copyFileSync(playStoreIconPath, iconOnlyPath);
    fs.copyFileSync(playStoreIconPath, iconForegroundPath);

    // Generate branded light/dark Splash screens for Capacitor Android assets
    generateSplashPng(playStoreIconPath, splashLightPath, '#FFFFFF');
    generateSplashPng(playStoreIconPath, splashDarkPath, '#0F172A');

    // Also update bundled web & public logos for offline/local APK shell
    const publicLogo = path.join(cwd, 'public', 'webstack-logo.png');
    const srcLogo = path.join(cwd, 'src', 'assets', 'webstack-logo.png');
    if (fs.existsSync(path.dirname(publicLogo))) {
      fs.copyFileSync(playStoreIconPath, publicLogo);
    }
    if (fs.existsSync(path.dirname(srcLogo))) {
      fs.copyFileSync(playStoreIconPath, srcLogo);
    }

    fs.rmSync(tempDownloadPath, { force: true });
    console.log('[ensure-android-permissions] Updated Capacitor icons, splash screens & Play Store 512x512 icon from custom icon_url/logo_url.');
  } else if (fs.existsSync(iconOnlyPath)) {
    generate512Png(iconOnlyPath, playStoreIconPath);
    generateSplashPng(iconOnlyPath, splashLightPath, '#FFFFFF');
    generateSplashPng(iconOnlyPath, splashDarkPath, '#0F172A');
  }
}

await prepareWhiteLabelAssets();

if (prepareAssetsOnly) {
  console.log('[ensure-android-permissions] Asset preparation complete.');
  process.exit(0);
}

const androidRoot = path.join(cwd, 'android');
const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.log('[ensure-android-permissions] AndroidManifest.xml not found, skipping native patches.');
  process.exit(0);
}

// 1. Ensure required Location, Background Service, Notification, Camera & Flashlight permissions in AndroidManifest.xml
const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.FLASHLIGHT',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
];

const requiredFeatures = [
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera.flash" android:required="false" />',
];

const mlkitMetadata =
  '<meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="barcode_ui" />';

let xml = fs.readFileSync(manifestPath, 'utf8');
let manifestChanged = false;

for (const perm of requiredPermissions) {
  if (!xml.includes(perm)) {
    xml = xml.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n    <application`
    );
    manifestChanged = true;
  }
}

for (const featureTag of requiredFeatures) {
  const nameMatch = featureTag.match(/android:name="([^"]+)"/);
  const featureName = nameMatch ? nameMatch[1] : featureTag;
  if (!xml.includes(featureName)) {
    xml = xml.replace('<application', `    ${featureTag}\n    <application`);
    manifestChanged = true;
  }
}

if (!xml.includes('com.google.mlkit.vision.DEPENDENCIES')) {
  xml = xml.replace('</application>', `        ${mlkitMetadata}\n    </application>`);
  manifestChanged = true;
}

if (manifestChanged) {
  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log(
    '[ensure-android-permissions] Updated AndroidManifest.xml with location, camera, flashlight & ML Kit barcode metadata.'
  );
} else {
  console.log('[ensure-android-permissions] AndroidManifest.xml already up to date.');
}

// 2. Update android/app/src/main/res/values/strings.xml with custom app_name if provided
const stringsXmlPath = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
if (effectiveAppName && fs.existsSync(stringsXmlPath)) {
  const escapedName = effectiveAppName
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, "\\'");

  let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
  stringsXml = stringsXml.replace(
    /<string name="app_name">.*?<\/string>/,
    `<string name="app_name">${escapedName}</string>`
  );
  stringsXml = stringsXml.replace(
    /<string name="title_activity_main">.*?<\/string>/,
    `<string name="title_activity_main">${escapedName}</string>`
  );
  fs.writeFileSync(stringsXmlPath, stringsXml, 'utf8');
  console.log(`[ensure-android-permissions] Updated Android strings.xml app_name -> ${effectiveAppName}`);
}

// 3. Enable Data Binding, update applicationId & optional Release Signing in android/app/build.gradle
const appBuildGradlePath = path.join(androidRoot, 'app', 'build.gradle');
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  let gradleChanged = false;

  if (!gradle.includes('dataBinding')) {
    gradle = gradle.replace(
      /android\s*\{/,
      `android {\n    buildFeatures {\n        dataBinding true\n    }`
    );
    gradleChanged = true;
    console.log(
      '[ensure-android-permissions] Enabled buildFeatures.dataBinding in android/app/build.gradle.'
    );
  }

  if (effectiveAppId && /applicationId\s+"[^"]+"/.test(gradle)) {
    const nextGradle = gradle.replace(
      /applicationId\s+"[^"]+"/,
      `applicationId "${effectiveAppId}"`
    );
    if (nextGradle !== gradle) {
      gradle = nextGradle;
      gradleChanged = true;
      console.log(
        `[ensure-android-permissions] Updated applicationId -> ${effectiveAppId}`
      );
    }
  }

  const rawVersionCode = (process.env.APP_VERSION_CODE || '').trim();
  const parsedVersionCode = Number.parseInt(rawVersionCode, 10);
  if (Number.isFinite(parsedVersionCode) && parsedVersionCode > 0 && /versionCode\s+\d+/.test(gradle)) {
    const nextGradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${parsedVersionCode}`);
    if (nextGradle !== gradle) {
      gradle = nextGradle;
      gradleChanged = true;
      console.log(`[ensure-android-permissions] Updated versionCode -> ${parsedVersionCode}`);
    }
  }

  const rawVersionName = (process.env.APP_VERSION_NAME || '').trim();
  if (rawVersionName && /versionName\s+"[^"]+"/.test(gradle)) {
    const safeVersionName = rawVersionName.replace(/"/g, '');
    const nextGradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${safeVersionName}"`);
    if (nextGradle !== gradle) {
      gradle = nextGradle;
      gradleChanged = true;
      console.log(`[ensure-android-permissions] Updated versionName -> ${safeVersionName}`);
    }
  }

  const keystorePath = (process.env.ANDROID_KEYSTORE_PATH || '').trim();
  const keystorePass = (process.env.ANDROID_KEYSTORE_PASSWORD || '').trim();
  const keyAlias = (process.env.ANDROID_KEY_ALIAS || '').trim();
  const keyPass = (process.env.ANDROID_KEY_PASSWORD || keystorePass).trim();

  if (
    keystorePath &&
    keystorePass &&
    keyAlias &&
    fs.existsSync(keystorePath) &&
    !gradle.includes('signingConfigs')
  ) {
    const escapedKs = keystorePath.replace(/\\/g, '/');
    const signingBlock = `    signingConfigs {
        release {
            storeFile file("${escapedKs}")
            storePassword "${keystorePass}"
            keyAlias "${keyAlias}"
            keyPassword "${keyPass}"
        }
    }
    buildTypes {`;
    if (gradle.includes('buildTypes {')) {
      gradle = gradle.replace('buildTypes {', signingBlock);
      gradle = gradle.replace(
        /release\s*\{/,
        `release {\n            signingConfig signingConfigs.release`
      );
      gradleChanged = true;
      console.log('[ensure-android-permissions] Configured release signingConfig in android/app/build.gradle.');
    }
  }

  if (gradleChanged) {
    fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
  }
}

// 4. Patch MainActivity.java to also grant WebView RESOURCE_VIDEO_CAPTURE + runtime CAMERA permission
function findFileRecursive(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.isFile() && entry.name === filename) {
      return full;
    }
  }
  return null;
}

const javaSrcDir = path.join(androidRoot, 'app', 'src', 'main', 'java');
const mainActivityPath = findFileRecursive(javaSrcDir, 'MainActivity.java');

if (mainActivityPath) {
  const existingJava = fs.readFileSync(mainActivityPath, 'utf8');
  const pkgMatch = existingJava.match(/^\s*package\s+([a-zA-Z0-9_.]+)\s*;/m);
  const packageName = pkgMatch ? pkgMatch[1] : effectiveAppId || 'uk.codix.webstack.courier';

  const patchedJava = `package ${packageName};

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.Arrays;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_REQUEST_CODE = 9001;
    private static final String HIGH_PRIORITY_CHANNEL_ID = "courier_orders_high";
    private PermissionRequest pendingCameraPermissionRequest = null;

    private boolean openInSystemBrowser(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return false;
        String lower = trimmed.toLowerCase();
        if (!lower.startsWith("https://") && !lower.startsWith("http://")) {
            return false;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(trimmed));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public class ExternalBrowserBridge {
        @JavascriptInterface
        public boolean openUrl(final String url) {
            return openInSystemBrowser(url);
        }
    }

    private void ensureHighPriorityOrderChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;
            NotificationChannel existing = manager.getNotificationChannel(HIGH_PRIORITY_CHANNEL_ID);
            if (existing != null) return;
            NotificationChannel channel = new NotificationChannel(
                HIGH_PRIORITY_CHANNEL_ID,
                "طلبات التوصيل الجديدة",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("تنبيهات فورية عالية الصوت للطلبات الجديدة");
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[] { 0, 320, 110, 320, 110, 420 });
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            AudioAttributes audioAttrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), audioAttrs);
            manager.createNotificationChannel(channel);
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureHighPriorityOrderChannel();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.addJavascriptInterface(new ExternalBrowserBridge(), "WebStackExternalBrowser");
            webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
                openInSystemBrowser(url);
            });
            webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null) return;
                    String[] resources = request.getResources();
                    boolean needsCamera = resources != null
                        && Arrays.asList(resources).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);

                    if (needsCamera) {
                        runOnUiThread(() -> {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                                && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                                    != PackageManager.PERMISSION_GRANTED) {
                                pendingCameraPermissionRequest = request;
                                ActivityCompat.requestPermissions(
                                    MainActivity.this,
                                    new String[] { Manifest.permission.CAMERA },
                                    CAMERA_PERMISSION_REQUEST_CODE
                                );
                            } else {
                                request.grant(resources);
                            }
                        });
                        return;
                    }

                    super.onPermissionRequest(request);
                }
            });
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == CAMERA_PERMISSION_REQUEST_CODE) {
            if (pendingCameraPermissionRequest != null) {
                PermissionRequest req = pendingCameraPermissionRequest;
                pendingCameraPermissionRequest = null;
                boolean granted = grantResults != null
                    && grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
                if (granted) {
                    req.grant(req.getResources());
                } else {
                    req.deny();
                }
            }
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }
}
`;

  fs.writeFileSync(mainActivityPath, patchedJava, 'utf8');
  console.log(
    `[ensure-android-permissions] Patched ${path.relative(cwd, mainActivityPath)} with WebView camera runtime permission handler.`
  );
} else {
  console.log('[ensure-android-permissions] MainActivity.java not found, skipping Java patch.');
}
