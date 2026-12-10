import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '../../theme/ThemeContext';
import {
  APPROX_PACK_MB,
  deleteModel,
  ENGLISH,
  LangCode,
  languageNames,
  listDownloadedModels,
} from '../../services/translate';
import { languageLabel } from '../../i18n/languages';

/**
 * Settings → Downloaded languages: the translation language packs on this
 * phone, each deletable (English is built in). Packs come back on demand the
 * next time a message in that language is translated.
 */
export const DownloadedLanguagesScreen = () => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const navigation = useNavigation<any>();
  const [languages, setLanguages] = useState<LangCode[] | null>(null);
  const [busy, setBusy] = useState<LangCode | null>(null);

  const load = useCallback(async () => {
    try {
      const codes = await listDownloadedModels();
      // English (built in) first, then by name.
      setLanguages(
        codes.sort((a, b) =>
          a === ENGLISH ? -1 : b === ENGLISH ? 1 : languageLabel(t, a).localeCompare(languageLabel(t, b)),
        ),
      );
    } catch {
      setLanguages([]);
      Alert.alert(t('translate.loadPacksFailed'), t('common.tryAgain'));
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const handleDelete = (code: LangCode) => {
    const name = languageLabel(t, code);
    Alert.alert(t('translate.deletePackTitle', { language: name }), t('translate.deletePackBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          setBusy(code);
          try {
            await deleteModel(code);
            setLanguages((prev) => prev?.filter((c) => c !== code) ?? null);
          } catch {
            Alert.alert(t('translate.deletePackFailed', { language: name }), t('common.tryAgain'));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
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
        <Text style={[styles.title, { color: colors.text }]}>{t('translate.downloadedLanguages')}</Text>
        <View style={styles.back} />
      </View>

      {languages === null ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={languages}
          keyExtractor={(code) => code}
          ListHeaderComponent={
            <Text style={[styles.lede, { color: colors.textSecondary }]}>
              {t('translate.downloadedHint')}
            </Text>
          }
          renderItem={({ item: code }) => {
            const builtIn = code === ENGLISH;
            const name = languageLabel(t, code);
            return (
              <View style={[styles.row, { borderBottomColor: colors.border }]}>
                <View style={styles.rowText}>
                  <Text style={[styles.rowTitle, { color: colors.text }]}>
                    {languageNames(code).nativeName}
                  </Text>
                  <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                    {builtIn
                      ? `${name} · ${t('translate.builtIn')}`
                      : `${name} · ${t('translate.approxSize', { size: APPROX_PACK_MB })}`}
                  </Text>
                </View>
                {!builtIn &&
                  (busy === code ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Pressable
                      onPress={() => handleDelete(code)}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.deleteBtn}
                      accessibilityRole="button"
                      accessibilityLabel={t('translate.deletePackTitle', { language: name })}
                    >
                      <Ionicons name="trash-outline" size={20} color={colors.danger} />
                    </Pressable>
                  ))}
              </View>
            );
          }}
        />
      )}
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
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  lede: { fontSize: 13, lineHeight: 19, padding: 16, paddingBottom: 8 },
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
  deleteBtn: { padding: 6 },
});
