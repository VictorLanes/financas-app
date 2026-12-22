package com.victorlanes.financas;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Desbloqueio por digital / rosto (BiometricPrompt do Android). */
@CapacitorPlugin(name = "Biometria")
public class BiometricPlugin extends Plugin {
    private static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_WEAK;

    @PluginMethod
    public void available(PluginCall call) {
        int r = BiometricManager.from(getContext()).canAuthenticate(AUTH);
        JSObject o = new JSObject();
        o.put("available", r == BiometricManager.BIOMETRIC_SUCCESS);
        o.put("code", r);
        call.resolve(o);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        final String title = call.getString("title", "Minhas Finanças");
        final String sub = call.getString("subtitle", "Use sua digital para entrar");
        final String neg = call.getString("cancel", "Usar PIN");
        final FragmentActivity act = getActivity();
        if (act == null) {
            call.reject("Sem tela");
            return;
        }
        act.runOnUiThread(() -> {
            try {
                BiometricPrompt prompt = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        JSObject o = new JSObject();
                        o.put("ok", true);
                        call.resolve(o);
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence msg) {
                        JSObject o = new JSObject();
                        o.put("ok", false);
                        o.put("code", code);
                        o.put("msg", String.valueOf(msg));
                        call.resolve(o);
                    }
                });
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(sub)
                        .setNegativeButtonText(neg)
                        .setAllowedAuthenticators(AUTH)
                        .build();
                prompt.authenticate(info);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }
}
