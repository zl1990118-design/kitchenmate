package com.kitchenmate.family;

import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private long lastBackPress = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 拦截系统返回键：先交给页面 JS 处理（关弹窗 / 退出灶台 / 回到点菜页）。
        // JS 返回 "true" 表示已在页面内消费；返回 "false" 表示已在首页，交给原生做「双击退出」。
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = (bridge != null) ? bridge.getWebView() : null;
                if (webView == null) {
                    doExitOrWarn();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return !!(window.__kitchenBack && window.__kitchenBack());}catch(e){return false;}})()",
                    new ValueCallback<String>() {
                        @Override
                        public void onReceiveValue(String value) {
                            if ("true".equals(value)) return; // 页面已处理
                            doExitOrWarn();
                        }
                    }
                );
            }
        });
    }

    private void doExitOrWarn() {
        long now = System.currentTimeMillis();
        if (now - lastBackPress < 2000) {
            finish();
        } else {
            lastBackPress = now;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, "再按一次返回键退出掌勺", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
}
