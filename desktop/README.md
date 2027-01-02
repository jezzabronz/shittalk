# Sh!tTalk for Windows

The same Sh!tTalk, in its own window, with hotkeys that work inside games, chat popups you can answer from, and its own screen picker.
It asks for the server's address, or an invite link, the first time it opens.

**Download:** `Shittalk-Setup-….exe` from the [releases page](https://github.com/jezzabronz/shittalk/releases). It isn't signed, so Windows warns about an unknown publisher: choose **More info**, then **Run anyway**.
It is an early version, and it doesn't update itself.

Hotkeys: the app listens for keys everywhere only while you have chosen a hotkey, and ignores every other key. See `keys.js`.

Build the installer:

    npm install
    docker run --rm -v "$PWD":/w -w /w electronuserland/builder:wine node node_modules/electron-builder/cli.js --win --x64 --publish never
