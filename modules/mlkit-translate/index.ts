/**
 * modules/mlkit-translate
 * ────────────────────────
 * Local Expo module wrapping Google ML Kit's on-device translation and
 * language identification:
 *   Android: com.google.mlkit:translate + com.google.mlkit:language-id
 *   iOS:     GoogleMLKit/Translate + GoogleMLKit/LanguageID
 *
 * Everything runs on the phone. The only network traffic is ML Kit itself
 * downloading a language pack (downloadModel).
 *
 * Only src/services/translate.ts imports this — the rest of the app goes
 * through that service.
 */
import { requireOptionalNativeModule } from 'expo';

export interface DownloadModelOptions {
  /** Wait for Wi-Fi instead of using mobile data. */
  wifiOnly: boolean;
}

export interface MlkitTranslateModule {
  /** Every language ML Kit can translate (its TranslateLanguage enum), as BCP-47 codes. */
  readonly supportedLanguages: string[];
  /** BCP-47 code of the text's language, or 'und' when ML Kit isn't sure. */
  identifyLanguage(text: string): Promise<string>;
  /** Language packs on this phone (English is always among them). */
  getDownloadedModels(): Promise<string[]>;
  downloadModel(lang: string, options: DownloadModelOptions): Promise<void>;
  deleteModel(lang: string): Promise<void>;
  /** Both languages' packs must already be downloaded. */
  translate(text: string, from: string, to: string): Promise<string>;
}

/**
 * Null when this build has no native side for it (Expo Go, web, or a dev
 * client built before the module was added) — translation is then hidden.
 */
const MlkitTranslate = requireOptionalNativeModule<MlkitTranslateModule>('MlkitTranslate');

export default MlkitTranslate;
