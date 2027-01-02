# Sh!tTalk for Android

The same Sh!tTalk, with what a browser can't do on a phone:

- Notifications that arrive when it's closed, and that you can answer from, with a few suggested replies
- A ringing phone when someone calls you, with Answer on it
- Calls that go on while the screen is off or you are in another app, with Mute and Hang up in the notification
- Pictures and videos straight from your gallery or camera. It only ever sees the ones you choose. iPhone-style HEIC pictures become JPEG, so everyone can see them
- Sharing to Sh!tTalk from any other app, and downloads into the phone's Downloads

**Download:** `Shittalk-….apk` from the [releases page](https://github.com/jezzabronz/shittalk/releases), on your phone. Android asks whether your browser may install apps: allow it. It needs Android 10 or newer, and Google Play services for notifications.
The first time, it asks for your server's address or an invite link. It is an early version, and it doesn't update itself: Settings, Android app tells you when there is a new one.

The server has to run 0.14.0 or newer. Sharing your screen from the phone isn't possible yet.

## How it works

The page runs in Android's own web view, and only your server's address and those of its slaves get to use the phone's features.
Your server sends notifications straight to Google with web push, encrypted so that Google can't read them. There is no Firebase account or any other server in between.

## Building it

    docker run --rm -v "$PWD":/w -w /w -e KEYSTORE=/path/to/your.jks -e KEYSTORE_PASSWORD=… <image with the Android SDK 36 and Gradle 9.4> gradle assembleRelease

An update only installs over an app that was signed with the same key.
