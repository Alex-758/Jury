package com.local.jury;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import android.graphics.Color;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(JuryPlugin.class);
        super.onCreate(state);
        android.content.pm.PackageInfo webview = WebView.getCurrentWebViewPackage();
        if (webview != null) {
            int major;
            try { major = Integer.parseInt(webview.versionName.split("\\.")[0]); }
            catch (NumberFormatException error) { major = 0; }
            if (major < 102 && !webview.packageName.equals("com.huawei.webview")) {
                new androidx.appcompat.app.AlertDialog.Builder(this).setTitle("需要更新系统 WebView")
                    .setMessage("当前 WebView 版本为 " + webview.versionName + "。请将 Android System WebView 更新到 102 或更新版本后重新打开 Jury。")
                    .setPositiveButton("打开系统设置", (dialog, which) -> {
                        startActivity(new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.parse("package:" + webview.packageName)));
                        finish();
                    }).setNegativeButton("关闭", (dialog, which) -> finish()).setCancelable(false).show();
            }
        }
        android.view.View content = findViewById(android.R.id.content);
        content.setBackgroundColor(Color.rgb(250, 249, 245));
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                ((JuryPlugin) getBridge().getPlugin("Jury").getInstance()).back();
            }
        });
    }
}
