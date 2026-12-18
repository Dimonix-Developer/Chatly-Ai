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
    private static final String API = "https://chatly-ai-cloud.dimasitokhov.workers.dev/v1/chat/completions";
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
        getWindow().setBackgroundDrawableResource(android.R.color.transparent);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        lp.y = dp(8);
        lp.width = dp(360);
        lp.height = WindowManager.LayoutParams.WRAP_CONTENT;
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        getWindow().setAttributes(lp);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        buildUi();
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

    private void buildUi() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(22), dp(18), dp(22), dp(22));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.rgb(20, 25, 37));
        bg.setCornerRadius(dp(30));
        bg.setStroke(dp(1), Color.argb(75,255,255,255));
        panel.setBackground(bg);
        panel.setElevation(dp(18));

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = new TextView(this);
        title.setText("✦  Chatly Assistant");
        title.setTextColor(Color.WHITE);
        title.setTextSize(20);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        top.addView(title, new LinearLayout.LayoutParams(0, dp(42), 1));
        Button close = button("×");
        close.setOnClickListener(v -> finish());
        top.addView(close);
        panel.addView(top);

        details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        title.setOnClickListener(v -> {
            boolean show = details.getVisibility() != View.VISIBLE;
            details.setVisibility(show ? View.VISIBLE : View.GONE);
            title.setText(show ? "✦  Chatly Assistant" : "✦  Chatly");
        });

        status = new TextView(this);
        status.setText("Готов помочь");
        status.setTextColor(Color.rgb(157, 177, 205));
        status.setTextSize(13);
        status.setPadding(0, dp(2), 0, dp(12));
        details.addView(status);

        ScrollView scroll = new ScrollView(this);
        answer = new TextView(this);
        answer.setText("Привет! Я Chatly. Что будем делать?");
        answer.setTextColor(Color.WHITE);
        answer.setTextSize(16);
        answer.setLineSpacing(dp(3), 1f);
        answer.setPadding(dp(15), dp(14), dp(15), dp(14));
        GradientDrawable bubble = new GradientDrawable();
        bubble.setColor(Color.rgb(34, 43, 60));
        bubble.setCornerRadius(dp(18));
        answer.setBackground(bubble);
        scroll.addView(answer);
        details.addView(scroll, new LinearLayout.LayoutParams(-1, dp(150)));

        input = new EditText(this);
        input.setSingleLine(false);
        input.setMinLines(1);
        input.setMaxLines(3);
        input.setTextColor(Color.WHITE);
        input.setHintTextColor(Color.rgb(145,155,172));
        input.setHint("Спроси Chatly…");
        input.setTextSize(16);
        input.setPadding(dp(14), dp(10), dp(14), dp(10));
        GradientDrawable field = new GradientDrawable();
        field.setColor(Color.rgb(31, 38, 53));
        field.setCornerRadius(dp(16));
        field.setStroke(dp(1), Color.rgb(66, 79, 103));
        input.setBackground(field);
        LinearLayout.LayoutParams ip = new LinearLayout.LayoutParams(-1, -2);
        ip.topMargin = dp(12);
        details.addView(input, ip);

        LinearLayout actions = new LinearLayout(this);
        actions.setGravity(Gravity.CENTER_VERTICAL);
        actions.setPadding(0, dp(10), 0, 0);
        Button mic = button("🎙 Голос");
        mic.setOnClickListener(v -> startListening());
        actions.addView(mic, new LinearLayout.LayoutParams(0, dp(48), 1));
        send = button("Отправить");
        send.setTextColor(Color.WHITE);
        send.setBackground(tintButton());
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(0, dp(48), 1);
        sp.leftMargin = dp(8);
        actions.addView(send, sp);
        send.setOnClickListener(v -> sendMessage());
        details.addView(actions);
        panel.addView(details);

        setContentView(panel);
        getWindow().setLayout(dp(360), WindowManager.LayoutParams.WRAP_CONTENT);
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
            @Override public void onReadyForSpeech(Bundle p) { status.setText("Слушаю…"); }
            @Override public void onBeginningOfSpeech() {}
            @Override public void onRmsChanged(float r) {}
            @Override public void onBufferReceived(byte[] b) {}
            @Override public void onEndOfSpeech() { status.setText("Обрабатываю речь…"); }
            @Override public void onError(int e) { status.setText("Не расслышал. Попробуй ещё раз."); }
            @Override public void onResults(Bundle b) {
                ArrayList<String> values = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (values != null && !values.isEmpty()) {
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