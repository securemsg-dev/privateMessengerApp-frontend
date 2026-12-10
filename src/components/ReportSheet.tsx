import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { useTheme } from '../theme/ThemeContext';
import { ReportReason, ReportEvidenceMessage } from '../services/api';
import { useTranslation } from 'react-i18next';

/**
 * Abuse-report sheet — the in-app half of Google Play's UGC reporting
 * requirement.
 *
 * The consent switch is the important part. YsChat is end-to-end encrypted,
 * so the server cannot see reported content; attaching decrypted messages is
 * the only way a moderator can judge a report, and it must be the user's
 * deliberate choice. Default OFF, and the copy states plainly what leaves the
 * device.
 */

interface ReasonOption {
  value: ReportReason;
  label: string;
  hint: string;
}

// label / hint are locale keys (report.*).
const REASONS: ReasonOption[] = [
  { value: 'harassment', label: 'report.harassment', hint: 'report.harassmentHint' },
  { value: 'spam', label: 'report.spam', hint: 'report.spamHint' },
  { value: 'hate_speech', label: 'report.hateSpeech', hint: 'report.hateSpeechHint' },
  { value: 'sexual_content', label: 'report.sexualContent', hint: 'report.sexualContentHint' },
  { value: 'child_safety', label: 'report.childSafety', hint: 'report.childSafetyHint' },
  { value: 'violence', label: 'report.violence', hint: 'report.violenceHint' },
  { value: 'impersonation', label: 'report.impersonation', hint: 'report.impersonationHint' },
  { value: 'other', label: 'report.other', hint: 'report.otherHint' },
];

interface Props {
  visible: boolean;
  contactName: string;
  /** Recent decrypted messages from the reported user, newest last. */
  availableEvidence: ReportEvidenceMessage[];
  submitting?: boolean;
  onClose: () => void;
  onSubmit: (args: {
    reason: ReportReason;
    details: string;
    includeMessages: boolean;
    alsoBlock: boolean;
  }) => void;
}

export const ReportSheet = ({
  visible,
  contactName,
  availableEvidence,
  submitting,
  onClose,
  onSubmit,
}: Props) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [includeMessages, setIncludeMessages] = useState(false);
  const [alsoBlock, setAlsoBlock] = useState(true);

  const evidenceCount = availableEvidence.length;

  const reset = () => {
    setReason(null);
    setDetails('');
    setIncludeMessages(false);
    setAlsoBlock(true);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = () => {
    if (!reason || submitting) return;
    onSubmit({ reason, details: details.trim(), includeMessages, alsoBlock });
    reset();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={handleClose}
      transparent={false}
    >
      {/*
       * A Modal renders in its own native window on iOS, so it needs its own
       * SafeAreaProvider — the app-root provider measures the app window, not
       * this one, and without a provider in scope SafeAreaView pads by zero.
       * That put Cancel/Submit under the iPhone status bar and out of reach.
       */}
      <SafeAreaProvider>
        <SafeAreaView
          style={[styles.root, { backgroundColor: colors.background }]}
          edges={['top', 'bottom']}
        >
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <Pressable onPress={handleClose} hitSlop={8} disabled={submitting}>
              <Text style={[styles.cancel, { color: colors.primary }]}>{t('common.cancel')}</Text>
            </Pressable>
            <Text style={[styles.title, { color: colors.text }]}>{t('report.title')}</Text>
            <Pressable
              onPress={handleSubmit}
              hitSlop={8}
              disabled={!reason || submitting}
            >
              {submitting ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text
                  style={[
                    styles.submit,
                    { color: reason ? colors.danger : colors.textSecondary },
                  ]}
                >
                  {t('report.submit')}
                </Text>
              )}
            </Pressable>
          </View>

          {/* Keeps the "what happened" box above the iOS keyboard. */}
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.flex}
          >
            <ScrollView
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={[styles.lede, { color: colors.textSecondary }]}>
                {t('report.lede', { name: contactName })}
              </Text>

              <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
                {t('report.reason')}
              </Text>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                {REASONS.map((opt, i) => {
                  const selected = reason === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => setReason(opt.value)}
                      style={[
                        styles.reasonRow,
                        i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                      ]}
                    >
                      <View style={styles.reasonText}>
                        <Text style={[styles.reasonLabel, { color: colors.text }]}>
                          {t(opt.label)}
                        </Text>
                        <Text style={[styles.reasonHint, { color: colors.textSecondary }]}>
                          {t(opt.hint)}
                        </Text>
                      </View>
                      <Ionicons
                        name={selected ? 'radio-button-on' : 'radio-button-off'}
                        size={20}
                        color={selected ? colors.primary : colors.textSecondary}
                      />
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
                {t('report.whatHappened')}
              </Text>
              <TextInput
                value={details}
                onChangeText={setDetails}
                placeholder={t('report.detailsPlaceholder')}
                placeholderTextColor={colors.textSecondary}
                multiline
                maxLength={2000}
                style={[
                  styles.detailsInput,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
              />

              {evidenceCount > 0 && (
                <>
                  <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
                    {t('report.evidence')}
                  </Text>
                  <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <View style={styles.switchRow}>
                      <View style={styles.switchText}>
                        <Text style={[styles.reasonLabel, { color: colors.text }]}>
                          {t('report.includeMessages')}
                        </Text>
                        <Text style={[styles.reasonHint, { color: colors.textSecondary }]}>
                          {t(evidenceCount === 1 ? 'report.includeMessagesHintOne' : 'report.includeMessagesHint', {
                            count: evidenceCount,
                            name: contactName,
                          })}
                        </Text>
                      </View>
                      <Switch
                        value={includeMessages}
                        onValueChange={setIncludeMessages}
                        trackColor={{ true: colors.primary }}
                      />
                    </View>
                  </View>
                  <Text style={[styles.consentNote, { color: colors.textSecondary }]}>
                    {t('report.consentNote')}
                  </Text>
                </>
              )}

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border, marginTop: 20 }]}>
                <View style={styles.switchRow}>
                  <View style={styles.switchText}>
                    <Text style={[styles.reasonLabel, { color: colors.text }]}>
                      {t('report.alsoBlock', { name: contactName })}
                    </Text>
                    <Text style={[styles.reasonHint, { color: colors.textSecondary }]}>
                      {t('report.alsoBlockHint')}
                    </Text>
                  </View>
                  <Switch
                    value={alsoBlock}
                    onValueChange={setAlsoBlock}
                    trackColor={{ true: colors.primary }}
                  />
                </View>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 17, fontWeight: '600' },
  cancel: { fontSize: 16 },
  submit: { fontSize: 16, fontWeight: '600' },
  body: { padding: 16, paddingBottom: 40 },
  lede: { fontSize: 14, lineHeight: 20, marginBottom: 20 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
    marginTop: 4,
  },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  reasonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  reasonText: { flex: 1, paddingRight: 12 },
  reasonLabel: { fontSize: 15, fontWeight: '500' },
  reasonHint: { fontSize: 12.5, lineHeight: 17, marginTop: 2 },
  detailsInput: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    minHeight: 90,
    textAlignVertical: 'top',
    fontSize: 15,
    marginBottom: 20,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  switchText: { flex: 1, paddingRight: 12 },
  consentNote: { fontSize: 12.5, lineHeight: 18, marginTop: 8 },
});
