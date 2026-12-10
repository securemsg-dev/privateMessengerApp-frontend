/**
 * store/slices/settingsSlice.ts
 * ──────────────────────────────
 * On-device user preferences: global notifications toggle, UI language and
 * the language messages are translated into.
 * Persisted via the secureStorage wrapper (no server round-trip — these are
 * per-device settings).
 */
import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';

import { clearPushTokenApi, PUSH_TOKEN_KEY } from '../../services/api';
import {
  registerPushToken,
  setNotificationsEnabledFlag,
} from '../../services/push';
import i18n from '../../i18n';
import {
  isSupportedLanguage,
  LangCode,
  normalizeLanguageTag,
  resolveTranslateTarget,
} from '../../services/translate';
import * as SecureStore from '../../utils/secureStorage';

export const NOTIFICATIONS_PREF_KEY = 'pref_notifications';
export const LANGUAGE_PREF_KEY = 'pref_language';
export const TRANSLATE_TO_PREF_KEY = 'pref_translate_to';

export type Language = 'en' | 'zh' | 'ms';

const LANGUAGES: readonly Language[] = ['en', 'zh', 'ms'];

interface SettingsState {
  notificationsEnabled: boolean;
  language: Language;
  /** "Translate messages into". null = follow the interface language. */
  translateTo: LangCode | null;
}

const initialState: SettingsState = {
  notificationsEnabled: true,
  language: 'en',
  translateTo: null,
};

/** The language "Translate" turns messages into. */
export const selectTranslateTo = (state: { settings: SettingsState }): LangCode =>
  resolveTranslateTarget(state.settings.translateTo, state.settings.language);

/** Load persisted prefs at app start (dispatched alongside rehydrateThunk). */
export const loadSettingsThunk = createAsyncThunk<SettingsState, void>(
  'settings/load',
  async () => {
    const [notifPref, langPref, translatePref] = await Promise.all([
      SecureStore.getItemAsync(NOTIFICATIONS_PREF_KEY),
      SecureStore.getItemAsync(LANGUAGE_PREF_KEY),
      SecureStore.getItemAsync(TRANSLATE_TO_PREF_KEY),
    ]);
    const notificationsEnabled = notifPref !== '0';
    const language: Language = LANGUAGES.find((l) => l === langPref) ?? 'en';
    const picked = translatePref ? normalizeLanguageTag(translatePref) : null;
    const translateTo = picked && isSupportedLanguage(picked) ? picked : null;
    setNotificationsEnabledFlag(notificationsEnabled);
    await i18n.changeLanguage(language);
    return { notificationsEnabled, language, translateTo };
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

/** Pick the "Translate messages into" language; null = follow the interface language. */
export const setTranslateToThunk = createAsyncThunk<LangCode | null, LangCode | null>(
  'settings/setTranslateTo',
  async (lang) => {
    if (lang) await SecureStore.setItemAsync(TRANSLATE_TO_PREF_KEY, lang);
    else await SecureStore.deleteItemAsync(TRANSLATE_TO_PREF_KEY);
    return lang;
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
        s.translateTo = a.payload.translateTo;
      })
      .addCase(setNotificationsEnabledThunk.fulfilled, (s, a: PayloadAction<boolean>) => {
        s.notificationsEnabled = a.payload;
      })
      .addCase(setLanguageThunk.fulfilled, (s, a: PayloadAction<Language>) => {
        s.language = a.payload;
      })
      .addCase(setTranslateToThunk.fulfilled, (s, a: PayloadAction<LangCode | null>) => {
        s.translateTo = a.payload;
      });
  },
});

export default settingsSlice.reducer;
