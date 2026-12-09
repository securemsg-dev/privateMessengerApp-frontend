# mlkit-translate (local Expo module)

On-device message translation and language detection with Google ML Kit.
Autolinked by Expo (everything under `frontend/modules/` is). App code must go
through `src/services/translate.ts`, never import this directly.

| | Android | iOS |
|---|---|---|
| Libraries | `com.google.mlkit:translate:17.0.3`, `com.google.mlkit:language-id:17.0.6` | `GoogleMLKit/Translate` + `GoogleMLKit/LanguageID` 9.0.0 |
| Minimum OS | app's minSdk (24) | iOS 15.5 (the app targets 16.4) |

**App size:** iOS about +37 MB installed (measured, Release arm64; almost all
ML Kit's translation engine, which is linked into the app binary). Android about
+18 MB installed per phone and ~+7.5 MB Play download (estimated from ML Kit's
native libraries); the all-ABI `preview` APK grows ~65 MB.

**Why a local module:** `@react-native-ml-kit/translate-text` (0.5.0) has no
iOS implementation and cannot check, download or delete language packs.
`expo-translate-text` uses Apple's Translation framework on iOS (iOS 18+, no
Malay).

**Privacy:** message text and translations stay on the phone. ML Kit downloads
language packs (~30 MB each) from Google, and also sends Google usage metrics
(device/app info, which languages were used/detected — never the text). There
is no official switch to turn the metrics off. Its iOS privacy manifests
declare Device ID, Product Interaction, Performance Data, Other Diagnostic
Data, Other User Content and Other Data Types (not linked to the user, not
tracking). Declare these in App Store Connect and the Play Data safety form —
see Google's [Android](https://developers.google.com/ml-kit/android-data-disclosure)
and [iOS](https://developers.google.com/ml-kit/ios-data-disclosure) pages.

**The iOS pod is named `ExpoMlkitTranslate` on purpose:** `MlkitTranslate`
differs from Google's `MLKitTranslate` pod only in letter case, and on macOS's
case-insensitive disk `pod install` then deletes this pod's files and fails.

**No iOS Simulator on Apple-silicon Macs:** Google ships ML Kit as fat
frameworks with only `x86_64` + device `arm64` slices, so arm64 simulator
builds fail to link. Test on a real iPhone.

## Smoke test on a dev build (no app UI needed)

Install a development build (`eas build --profile development`), start Metro
(`npx expo start`), press `j` to open React Native DevTools, and in its console:

```js
const T = globalThis.expo.modules.MlkitTranslate;
T.supportedLanguages.length                     // ~59
await T.identifyLanguage('안녕하세요, 만나서 반가워요') // 'ko'
await T.getDownloadedModels()                    // ['en']
await T.downloadModel('ko', { wifiOnly: false }) // ~30 MB, resolves when done
await T.translate('안녕하세요, 만나서 반가워요', 'ko', 'en')
// Airplane mode on, then translate again: still works offline.
await T.deleteModel('ko'); await T.getDownloadedModels() // ['en']
```

`wifiOnly: true` makes Android wait for Wi-Fi before the download even starts,
so the app downloads on any network and only *recommends* Wi-Fi in its prompt.
