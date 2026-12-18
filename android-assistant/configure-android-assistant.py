#!/usr/bin/env python3
from pathlib import Path

manifest = Path("android/app/src/main/AndroidManifest.xml")
text = manifest.read_text(encoding="utf-8")
permissions = [
    '    <uses-permission android:name="android.permission.INTERNET" />',
    '    <uses-permission android:name="android.permission.RECORD_AUDIO" />'
]
for item in permissions:
    name = item.split('"')[1]
    if name not in text:
        text = text.replace("<application", item + "\n    <application", 1)

activity = """        <activity
            android:name=".ChatlyAssistantActivity"
            android:exported="true"
            android:excludeFromRecents="true"
            android:taskAffinity=""
            android:launchMode="singleTask"
            android:noHistory="true"
            android:theme="@style/Theme.ChatlyAssistant">
            <intent-filter>
                <action android:name="android.intent.action.ASSIST" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>
"""
if "ChatlyAssistantActivity" not in text:
    text = text.replace("</application>", activity + "    </application>", 1)
manifest.write_text(text, encoding="utf-8")

java_dir = Path("android/app/src/main/java/com/dimonix/chatlyai")
java_dir.mkdir(parents=True, exist_ok=True)
source = Path("android-assistant/ChatlyAssistantActivity.java")
(java_dir / source.name).write_text(source.read_text(encoding="utf-8"), encoding="utf-8")

styles = Path("android/app/src/main/res/values/styles.xml")
styles_text = styles.read_text(encoding="utf-8")
style = """
    <style name="Theme.ChatlyAssistant" parent="@android:style/Theme.Material.Light.NoActionBar">
        <item name="android:windowIsTranslucent">true</item>
        <item name="android:windowIsFloating">true</item>
        <item name="android:windowCloseOnTouchOutside">true</item>
        <item name="android:windowBackground">@android:color/transparent</item>
        <item name="android:windowNoTitle">true</item>
        <item name="android:backgroundDimEnabled">false</item>
        <item name="android:windowActionModeOverlay">true</item>
        <item name="android:colorAccent">#7895FF</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
"""
if "Theme.ChatlyAssistant" not in styles_text:
    styles_text = styles_text.replace("</resources>", style + "\n</resources>")
styles.write_text(styles_text, encoding="utf-8")
