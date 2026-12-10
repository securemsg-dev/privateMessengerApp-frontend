import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';

import type { AppDispatch, RootState } from '../../../store';
import { toggleShowOriginal } from '../../../store/slices/translationSlice';
import { languageLabel } from '../../../i18n/languages';

interface Props {
  messageId: string;
  colors: { text: string; textSecondary: string; border: string; accent?: string; primary: string };
  /** The bubble's long-press, so it still opens the menu from the label. */
  onLongPress: () => void;
}

/**
 * Under a received text message: "Translating…" / "Downloading Korean…"
 * while busy, then the translation with "Translated from Korean · Show
 * original". Renders nothing for an untranslated message.
 */
export const TranslationBlock = ({ messageId, colors, onLongPress }: Props) => {
  const { t } = useTranslation();
  const dispatch = useDispatch<AppDispatch>();
  const translation = useSelector((s: RootState) => s.translation.byMessageId[messageId]);
  const pending = useSelector((s: RootState) => !!s.translation.pending[messageId]);
  const downloading = useSelector((s: RootState) => s.translation.downloading[messageId]);

  const names = downloading?.map((code) => languageLabel(t, code)) ?? [];
  const busy = downloading
    ? t('translate.downloading', {
        language:
          names.length > 1
            ? t('translate.twoLanguages', { first: names[0], second: names[1] })
            : names[0],
      })
    : pending
    ? t('translate.translating')
    : null;

  if (busy) {
    return (
      <View
        style={[styles.section, { borderTopColor: colors.border }]}
        accessibilityLiveRegion="polite"
      >
        <View style={styles.busyRow}>
          <ActivityIndicator size="small" color={colors.textSecondary} />
          <Text style={[styles.label, { color: colors.textSecondary }]}>{busy}</Text>
        </View>
      </View>
    );
  }
  if (!translation) return null;

  const toggle = () => dispatch(toggleShowOriginal(messageId));
  const linkColor = colors.accent ?? colors.primary;

  if (translation.showOriginal) {
    return (
      <Pressable
        onPress={toggle}
        onLongPress={onLongPress}
        delayLongPress={600}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t('translate.showTranslation')}
        style={styles.collapsed}
      >
        <Text style={[styles.label, { color: linkColor }]}>{t('translate.showTranslation')}</Text>
      </Pressable>
    );
  }

  const from = languageLabel(t, translation.from);
  return (
    <View style={[styles.section, { borderTopColor: colors.border }]}>
      <Text style={[styles.text, { color: colors.text }]}>{translation.text}</Text>
      <Pressable
        onPress={toggle}
        onLongPress={onLongPress}
        delayLongPress={600}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`${t('translate.translatedFrom', { language: from })}. ${t(
          'translate.showOriginal',
        )}`}
      >
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          {t('translate.translatedFrom', { language: from })}
          {' · '}
          <Text style={{ color: linkColor, fontWeight: '600' }}>{t('translate.showOriginal')}</Text>
        </Text>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  section: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  // Follows the translated text's own direction (Arabic, Hebrew, Urdu…).
  text: { fontSize: 15, lineHeight: 21, writingDirection: 'auto' },
  label: { fontSize: 12, lineHeight: 16 },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  collapsed: { marginTop: 6 },
});
