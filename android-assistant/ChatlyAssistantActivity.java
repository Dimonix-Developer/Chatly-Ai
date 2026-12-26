package com.dimonix.chatlyai;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.RecognitionListener;
import android.speech.tts.TextToSpeech;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class ChatlyAssistantActivity extends Activity {
    private static final String API = "https://chatly-cloud-api-xvqu.onrender.com/v1/chat/completions";
    private static final int MIC_PERMISSION = 731;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private EditText input;
    private TextView answer;
    private TextView status;
    private Button send;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private LinearLayout details;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().requestFeature(Window.FEATURE_NO_TITLE);
        overridePendingTransition(0, 0);
        getWindow().setWindowAnimations(0);
        getWindow().setBackgroundDrawableResource(android.R.color.transparent);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        lp.y = dp(4);
        lp.width = dp(232);
        lp.height = dp(66);
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        getWindow().setAttributes(lp);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        buildUi();
        // Keep the Dynamic-Island capsule compact; start voice capture immediately.
        expanded = false;
        details.setVisibility(View.GONE);
        islandTitle.setText("Chatly");
        getWindow().setLayout(dp(232), dp(66));
        panel.post(this::startListening);
        tts = new TextToSpeech(this, result -> {
            if (result == TextToSpeech.SUCCESS) {
                Locale russian = new Locale("ru", "RU");
                int languageResult = tts.setLanguage(russian);
                if (languageResult >= TextToSpeech.LANG_AVAILABLE) {
                    // Prefer the highest-quality installed Russian voice; network voices
                    // are usually more natural, while a local voice remains the fallback.
                    android.speech.tts.Voice bestVoice = null;
                    int bestScore = Integer.MIN_VALUE;
                    if (tts.getVoices() != null) {
                        for (android.speech.tts.Voice voice : tts.getVoices()) {
                            if (!"ru".equalsIgnoreCase(voice.getLocale().getLanguage())) continue;
                            int score = voice.getQuality() * 10;
                            if (voice.getFeatures() != null && voice.getFeatures().contains("networkTts")) score += 1000;
                            if (voice.isNetworkConnectionRequired()) score += 100;
                            if (score > bestScore) { bestScore = score; bestVoice = voice; }
                        }
                    }
                    if (bestVoice != null) tts.setVoice(bestVoice);
                    tts.setSpeechRate(0.94f);
                    tts.setPitch(1.02f);
                    ttsReady = true;
                }
            }
        });
    }

    private int dp(float v) { return (int)(v * getResources().getDisplayMetrics().density + 0.5f); }

    private LinearLayout panel;
    private TextView islandTitle;
    private Button closeButton;
    private SiriWave wave;
    private boolean expanded = false;

    private void buildUi() {
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_VERTICAL);
        panel.setPadding(dp(15), dp(10), dp(15), dp(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.rgb(8, 10, 17));
        bg.setCornerRadius(dp(34));
        bg.setStroke(dp(1), Color.argb(78,145,166,255));
        panel.setBackground(bg);
        panel.setElevation(dp(28));

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setMinimumHeight(dp(44));
        wave = new SiriWave(this);
        header.addView(wave, new LinearLayout.LayoutParams(dp(48), dp(40)));

        islandTitle = new TextView(this);
        islandTitle.setText("Chatly");
        islandTitle.setTextColor(Color.WHITE);
        islandTitle.setTextSize(14);
        islandTitle.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(0, dp(40), 1);
        titleParams.leftMargin = dp(9);
        header.addView(islandTitle, titleParams);

        closeButton = button("×");
        closeButton.setTextSize(19);
        closeButton.setVisibility(View.GONE);
        closeButton.setOnClickListener(v -> setExpanded(false));
        header.addView(closeButton);
        header.setOnClickListener(v -> { if (!expanded) setExpanded(true); });
        panel.addView(header);

        details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        details.setVisibility(View.GONE);
        details.setPadding(0, dp(8), 0, 0);

        status = new TextView(this);
        status.setText("Готов помочь");
        status.setTextColor(Color.rgb(160,160,170));
        status.setTextSize(12);
        status.setPadding(dp(2), 0, 0, dp(10));
        details.addView(status);

        ScrollView scroll = new ScrollView(this);
        answer = new TextView(this);
        answer.setText("Привет! Я Chatly. Что будем делать?");
        answer.setTextColor(Color.WHITE);
        answer.setTextSize(16);
        answer.setLineSpacing(dp(3), 1f);
        answer.setPadding(dp(14), dp(13), dp(14), dp(13));
        GradientDrawable bubble = new GradientDrawable();
        bubble.setColor(Color.rgb(28, 29, 34));
        bubble.setCornerRadius(dp(17));
        answer.setBackground(bubble);
        scroll.addView(answer);
        details.addView(scroll, new LinearLayout.LayoutParams(-1, dp(145)));

        input = new EditText(this);
        input.setSingleLine(false);
        input.setMinLines(1);
        input.setMaxLines(3);
        input.setTextColor(Color.WHITE);
        input.setHintTextColor(Color.rgb(145,145,153));
        input.setHint("Спросить Chatly…");
        input.setTextSize(15);
        input.setPadding(dp(13), dp(10), dp(13), dp(10));
        GradientDrawable field = new GradientDrawable();
        field.setColor(Color.rgb(30,30,34));
        field.setCornerRadius(dp(15));
        field.setStroke(dp(1), Color.rgb(65,65,72));
        input.setBackground(field);
        LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(-1, -2);
        ip.topMargin = dp(10);
        details.addView(input, ip);

        LinearLayout actions = new LinearLayout(this);
        actions.setGravity(Gravity.CENTER_VERTICAL);
        actions.setPadding(0, dp(9), 0, 0);
        Button mic = button("Голос");
        mic.setOnClickListener(v -> startListening());
        actions.addView(mic, new LinearLayout.LayoutParams(0, dp(43), 1));
        send = button("Отправить");
        send.setTextColor(Color.WHITE);
        send.setBackground(tintButton());
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(0, dp(43), 1);
        sp.leftMargin = dp(8);
        actions.addView(send, sp);
        send.setOnClickListener(v -> sendMessage());
        details.addView(actions);
        panel.addView(details);

        // The capsule is intentionally non-expanding.
        setContentView(panel);
        getWindow().setLayout(dp(232), dp(66));
    }

    private void setExpanded(boolean value) {
        if (expanded == value) return;
        expanded = value;
        final int fromW = getWindow().getAttributes().width;
        final int fromH = getWindow().getAttributes().height;
        final int toW = dp(value ? 360 : 232);
        final int toH = dp(value ? 420 : 66);
        if (value) {
            details.setVisibility(View.VISIBLE);
            islandTitle.setText("Chatly Assistant");
            if (closeButton != null) closeButton.setVisibility(View.VISIBLE);
        } else {
            details.setVisibility(View.GONE);
            islandTitle.setText("Chatly");
            if (closeButton != null) closeButton.setVisibility(View.GONE);
            if (input != null) {
                android.view.inputmethod.InputMethodManager imm =
                    (android.view.inputmethod.InputMethodManager)getSystemService(INPUT_METHOD_SERVICE);
                if (imm != null) imm.hideSoftInputFromWindow(input.getWindowToken(), 0);
            }
        }
        android.animation.ValueAnimator animator = android.animation.ValueAnimator.ofFloat(0f, 1f);
        animator.setDuration(280);
        animator.setInterpolator(new android.view.animation.DecelerateInterpolator());
        animator.addUpdateListener(a -> {
            float f = (Float)a.getAnimatedValue();
            WindowManager.LayoutParams p = getWindow().getAttributes();
            p.width = (int)(fromW + (toW - fromW) * f);
            p.height = (int)(fromH + (toH - fromH) * f);
            getWindow().setAttributes(p);
            GradientDrawable d = (GradientDrawable)panel.getBackground();
            d.setCornerRadius(dp(34));
            panel.setPadding(dp(15), dp(10), dp(15), dp(value ? 14 : 10));
        });
        animator.start();
    }

    private static class SiriWave extends View {
        private final float density;
        private int px(float value) { return (int)(value * density + 0.5f); }
        private final android.graphics.Paint paint = new android.graphics.Paint(3);
        private final android.graphics.RectF rect = new android.graphics.RectF();
        private final long started = android.os.SystemClock.uptimeMillis();
        private float level = 0.28f;
        void setLevel(float value) {
            level = Math.max(0.12f, Math.min(1f, (value + 2f) / 12f));
            postInvalidateOnAnimation();
        }
        SiriWave(android.content.Context context) { super(context); density = context.getResources().getDisplayMetrics().density; setLayerType(View.LAYER_TYPE_SOFTWARE, null); }
        @Override protected void onDraw(android.graphics.Canvas canvas) {
            super.onDraw(canvas);
            float t = (android.os.SystemClock.uptimeMillis() - started) / 210f;
            float cx = getWidth() / 2f, cy = getHeight() / 2f;
            float[] heights = {7, 11, 16, 21, 19, 14, 9};
            int[] colors = {0xFF53C8FF,0xFF6DAAFF,0xFF8875FF,0xFFFF72C6,0xFFB477FF,0xFF8C7BFF,0xFF58D7FF};
            float gap = px(2.8f), barW = px(3.0f);
            float total = 7 * barW + 6 * gap;
            float x = cx - total / 2f;
            for (int i = 0; i < 7; i++) {
                float pulse = 0.28f + level * 0.72f;
                float h = px(heights[i] * pulse * (0.48f + 0.52f * Math.abs((float)Math.sin(t + i * 0.72f))));
                paint.setColor(colors[i]);
                paint.setStyle(android.graphics.Paint.Style.FILL);
                rect.set(x, cy - h/2f, x + barW, cy + h/2f);
                canvas.drawRoundRect(rect, barW, barW, paint);
                x += barW + gap;
            }
            postInvalidateDelayed(32);
        }
    }

    private Button button(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(14);
        b.setTextColor(Color.rgb(224,232,245));
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.rgb(48,58,77));
        d.setCornerRadius(dp(14));
        b.setBackground(d);
        return b;
    }

    private GradientDrawable tintButton() {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.rgb(76, 105, 235));
        d.setCornerRadius(dp(14));
        return d;
    }

    private void sendMessage() {
        String prompt = input.getText().toString().trim();
        if (prompt.isEmpty()) return;
        input.setText("");
        answer.setText("Думаю…");
        status.setText("Chatly AI отвечает");
        send.setEnabled(false);
        executor.execute(() -> {
            String result;
            try {
                JSONObject body = new JSONObject();
                body.put("model", "glm-4.7-flash");
                JSONArray messages = new JSONArray();
                messages.put(new JSONObject().put("role", "system").put("content",
                    "Ты Chatly Assistant — голосовой системный помощник Android. Отвечай на русском языке, кратко и полезно. Если просят действие, которое ты не можешь выполнить на телефоне, честно объясни ограничение."));
                messages.put(new JSONObject().put("role", "user").put("content", prompt));
                body.put("messages", messages);
                body.put("temperature", 0.4);
                body.put("max_tokens", 700);
                body.put("stream", false);
                HttpURLConnection c = (HttpURLConnection)new URL(API).openConnection();
                c.setRequestMethod("POST");
                c.setConnectTimeout(15000);
                c.setReadTimeout(60000);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                c.setRequestProperty("Origin", "https://dimonix-developer.github.io");
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
                int code = c.getResponseCode();
                InputStream stream = code >= 200 && code < 300 ? c.getInputStream() : c.getErrorStream();
                StringBuilder raw = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) raw.append(line);
                }
                c.disconnect();
                if (code < 200 || code >= 300) throw new Exception("Сервер ответил HTTP " + code);
                JSONObject json = new JSONObject(raw.toString());
                result = json.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content").trim();
            } catch (Exception e) {
                result = "Не удалось получить ответ от Chatly AI. Проверь подключение и доступность облачной модели. (" + e.getMessage() + ")";
            }
            final String output = result;
            runOnUiThread(() -> {
                answer.setText(output);
                status.setText("Готово");
                islandTitle.setText("Chatly");
                send.setEnabled(true);
                if (ttsReady) tts.speak(output, TextToSpeech.QUEUE_FLUSH, null, "chatly-answer");
            });
        });
    }

    private void startListening() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC_PERMISSION);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Toast.makeText(this, "Распознавание речи недоступно", Toast.LENGTH_SHORT).show();
            return;
        }
        if (recognizer != null) recognizer.destroy();
        recognizer = SpeechRecognizer.createSpeechRecognizer(this);
        recognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle p) {
                status.setText("Слушаю…");
                islandTitle.setText("Слушаю");
            }
            @Override public void onBeginningOfSpeech() { islandTitle.setText("Слушаю тебя"); }
            @Override public void onRmsChanged(float r) { if (wave != null) wave.setLevel(r); }
            @Override public void onBufferReceived(byte[] b) {}
            @Override public void onEndOfSpeech() {
                status.setText("Обрабатываю речь…");
                islandTitle.setText("Думаю…");
            }
            @Override public void onError(int e) {
                setExpanded(true);
                status.setText("Не расслышал. Нажми «Голос» и попробуй ещё раз.");
                islandTitle.setText("Chatly");
            }
            @Override public void onResults(Bundle b) {
                ArrayList<String> values = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (values != null && !values.isEmpty()) {
                    setExpanded(true);
                    input.setText(values.get(0));
                    input.setSelection(input.length());
                    sendMessage();
                }
            }
            @Override public void onPartialResults(Bundle b) {}
            @Override public void onEvent(int e, Bundle p) {}
        });
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU");
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        recognizer.startListening(intent);
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == MIC_PERMISSION && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) startListening();
    }

    @Override protected void onDestroy() {
        if (recognizer != null) recognizer.destroy();
        if (tts != null) { tts.stop(); tts.shutdown(); }
        executor.shutdownNow();
        super.onDestroy();
    }
}