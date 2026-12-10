import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';

import { useTheme } from '../../theme/ThemeContext';
import type { AppDispatch, RootState } from '../../store';
import { setTranslateToThunk } from '../../store/slices/settingsSlice';
import { LangCode, SUPPORTED_LANGUAGES, toMlKitLanguage } from '../../services/translate';
import { languageLabel } from '../../i18n/languages';

/**
 * Settings → Translate messages to. Every language ML Kit translates, by
 * native name and name in the interface language, searchable. The first row
 * follows the interface language (the default).
 */

interface Row {
  /** null = same as the app language. */
  code: LangCode | null;
  title: string;
  subtitle: string;
}

export const TranslateToScreen = () => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const navigation = useNavigation<any>();
  const dispatch = useDispatch<AppDispatch>();
  const picked = useSelector((s: RootState) => s.settings.translateTo);
  const appLanguage = useSelector((s: RootState) => s.settings.language);
  const [query, setQuery] = useState('');

  const rows = useMemo<Row[]>(() => {
    const languages = SUPPORTED_LANGUAGES.map((l) => ({
      code: l.code,
      title: l.nativeName,
      subtitle: languageLabel(t, l.code),
      english: l.englishName,
    })).sort((a, b) => a.subtitle.localeCompare(b.subtitle));
    const q = query.trim().toLowerCase();
    const matches = q
      ? languages.filter((l) =>
          [l.title, l.subtitle, l.english, l.code].some((v) => v.toLowerCase().includes(q)),
        )
      : languages;
    const followApp: Row = {
      code: null,
      title: t('translate.matchAppLanguage'),
      subtitle: languageLabel(t, toMlKitLanguage(appLanguage)),
    };
    return q ? matches : [followApp, ...matches];
  }, [t, query, appLanguage]);

  const choose = (code: LangCode | null) => {
    if (code !== picked) dispatch(setTranslateToThunk(code));
    navigation.goBack();
  };

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={8}
          style={styles.back}
          accessibilityRole="button"
          accessibilityLabel={t('translate.back')}
        >
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Text style={[styles.title, { color: colors.text }]}>{t('translate.translateTo')}</Text>
        <View style={styles.back} />
      </View>

      <View style={[styles.search, { backgroundColor: colors.surface }]}>
        <Ionicons name="search" size={16} color={colors.textSecondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('translate.searchLanguages')}
          placeholderTextColor={colors.textSecondary}
          style={[styles.searchInput, { color: colors.text }]}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          accessibilityLabel={t('translate.searchLanguages')}
        />
      </View>

      <FlatList
        data={rows}
        keyExtractor={(r) => r.code ?? 'app'}
        keyboardShouldPersistTaps="handled"
        accessibilityRole="radiogroup"
        ListEmptyComponent={
          <Text style={[styles.empty, { color: colors.textSecondary }]}>
            {t('translate.noLanguagesFound')}
          </Text>
        }
        renderItem={({ item }) => {
          // "Same as app language" is ticked only while nothing is picked, so
          // an explicit pick of the same language stays explicit.
          const checked = item.code === picked;
          return (
            <Pressable
              onPress={() => choose(item.code)}
              style={({ pressed }) => [
                styles.row,
                { borderBottomColor: colors.border },
                pressed && { backgroundColor: colors.surface },
              ]}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              accessibilityLabel={`${item.title}, ${item.subtitle}`}
            >
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: colors.text }]}>{item.title}</Text>
                <Text style={[styles.rowSub, { color: colors.textSecondary }]}>{item.subtitle}</Text>
              </View>
              {checked && <Ionicons name="checkmark" size={20} color={colors.accent} />}
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  back: { width: 40, alignItems: 'center' },
  title: { fontSize: 17, fontWeight: '600' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 9 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '500' },
  rowSub: { fontSize: 12.5, marginTop: 2 },
  empty: { textAlign: 'center', paddingTop: 40, fontSize: 14 },
});
