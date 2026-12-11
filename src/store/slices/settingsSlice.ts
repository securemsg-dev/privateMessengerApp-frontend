/**
 * store/slices/settingsSlice.ts
 * ──────────────────────────────
 * On-device user preferences: global notifications toggle and UI language
 * (messages are translated into the UI language).
 * Persisted via the secureStorage wrapper (no server round-trip — these are
 * per-device settings).
 */
import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';
import { getLocales } from 'expo-localization';

import { clearPushTokenApi, PUSH_TOKEN_KEY } from '../../services/api';
import {
  registerPushToken,
  setNotificationsEnabledFlag,
} from '../../services/push';
import i18n, { Language, LANGUAGES } from '../../i18n';
import { LangCode, toMlKitLanguage } from '../../services/translate';
import * as SecureStore from '../../utils/secureStorage';

export const NOTIFICATIONS_PREF_KEY = 'pref_notifications';
export const LANGUAGE_PREF_KEY = 'pref_language';
/** Removed setting ("Translate messages to"); deleted on load if still saved. */
export const OLD_TRANSLATE_TO_PREF_KEY = 'pref_translate_to';

export type { Language };
export { LANGUAGES };

/** Phone language codes that mean one of the app languages. */
const PHONE_LANGUAGE_ALIASES: Record<string, Language> = { tl: 'fil' };

/**
 * The app language for someone who hasn't picked one: the first of the
 * phone's languages the app has, else English.
 */
export function phoneAppLanguage(): Language {
  try {
    for (const locale of getLocales()) {
      const code = (locale.languageCode ?? locale.languageTag.split(/[-_]/)[0]).toLowerCase();
      const match = PHONE_LANGUAGE_ALIASES[code] ?? LANGUAGES.find((l) => l === code);
      if (match) return match;
    }
  } catch {
    /* no locale info: English */
  }
  return 'en';
}

interface SettingsState {
  notificationsEnabled: boolean;
  language: Language;
}

const initialState: SettingsState = {
  notificationsEnabled: true,
  language: 'en',
};

/** The language "Translate" turns messages into: always the app language. */
export const selectTranslateTo = (state: { settings: SettingsState }): LangCode =>
  toMlKitLanguage(state.settings.language);

/** Load persisted prefs at app start (dispatched alongside rehydrateThunk). */
export const loadSettingsThunk = createAsyncThunk<SettingsState, void>(
  'settings/load',
  async () => {
    const [notifPref, langPref] = await Promise.all([
      SecureStore.getItemAsync(NOTIFICATIONS_PREF_KEY),
      SecureStore.getItemAsync(LANGUAGE_PREF_KEY),
    ]);
    const notificationsEnabled = notifPref !== '0';
    const language: Language = LANGUAGES.find((l) => l === langPref) ?? phoneAppLanguage();
    SecureStore.deleteItemAsync(OLD_TRANSLATE_TO_PREF_KEY).catch(() => {});
    setNotificationsEnabledFlag(notificationsEnabled);
    await i18n.changeLanguage(language);
    return { notificationsEnabled, language };
  },
);

/**
 * Toggle notifications. Off = detach the push token server-side (background
 * pushes stop) + suppress foreground banners via the module flag. On =
 * re-register the token.
 */
export const setNotificationsEnabledThunk = createAsyncThunk<boolean, boolean>(
  'settings/setNotificationsEnabled',
  async (enabled) => {
    setNotificationsEnabledFlag(enabled);
    await SecureStore.setItemAsync(NOTIFICATIONS_PREF_KEY, enabled ? '1' : '0');
    if (enabled) {
      await registerPushToken();
    } else {
      // Best-effort: an offline toggle still applies locally; the stale
      // server token is replaced on the next toggle-on or login.
      try {
        const pushToken = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
        if (pushToken) {
          await clearPushTokenApi(pushToken);
          await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
        }
      } catch {
        /* push-token cleanup is best-effort */
      }
    }
    return enabled;
  },
);

/** Switch UI language; applies immediately via react-i18next re-render. */
export const setLanguageThunk = createAsyncThunk<Language, Language>(
  'settings/setLanguage',
  async (language) => {
    await SecureStore.setItemAsync(LANGUAGE_PREF_KEY, language);
    await i18n.changeLanguage(language);
    return language;
  },
);

const settingsSlice = createSlice({
  name: 'settings',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(loadSettingsThunk.fulfilled, (s, a: PayloadAction<SettingsState>) => {
        s.notificationsEnabled = a.payload.notificationsEnabled;
        s.language = a.payload.language;
      })
      .addCase(setNotificationsEnabledThunk.fulfilled, (s, a: PayloadAction<boolean>) => {
        s.notificationsEnabled = a.payload;
      })
      .addCase(setLanguageThunk.fulfilled, (s, a: PayloadAction<Language>) => {
        s.language = a.payload;
      });
  },
});

export default settingsSlice.reducer;
