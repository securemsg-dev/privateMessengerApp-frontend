import React, { RefObject } from 'react';
import {
  NativeSyntheticEvent,
  TextInput,
  TextInputSelectionChangeEventData,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ON_PRIMARY, styles } from './styles';
import { useTranslation } from 'react-i18next';

interface Colors {
  text: string;
  textSecondary: string;
  surface: string;
  border: string;
  primary: string;
  background: string;
}

interface Props {
  text: string;
  setText: (t: string) => void;
  firstName: string;
  trayOpen: boolean;
  colors: Colors;
  textInputRef: RefObject<TextInput | null>;
  recPan: { panHandlers: object };
  handleSend: () => void;
  closeTray: () => void;
  handleCamera: () => Promise<void>;
  togglePlus: () => void;
  /** Opens the emoji picker sheet. */
  onEmojiPress: () => void;
  /** Cursor tracking so picked emoji land where the user was typing. */
  onSelectionChange: (e: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => void;
}

export const ChatComposer = ({
  text,
  setText,
  firstName,
  trayOpen,
  colors,
  textInputRef,
  recPan,
  handleSend,
  closeTray,
  handleCamera,
  togglePlus,
  onEmojiPress,
  onSelectionChange,
}: Props) => {
  const { t } = useTranslation();
  return (
  <View
    style={[
      styles.composer,
      { backgroundColor: colors.background, borderTopColor: colors.border },
    ]}
  >
    <View
      style={[
        styles.inputWrap,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <TouchableOpacity
        onPress={onEmojiPress}
        style={styles.inlineBtnLeft}
        activeOpacity={0.7}
      >
        <Ionicons name="happy-outline" size={22} color={colors.textSecondary} />
      </TouchableOpacity>
      <TextInput
        ref={textInputRef}
        style={[styles.textInput, { color: colors.text }]}
        placeholder={t('chat.messagePlaceholder', { name: firstName })}
        placeholderTextColor={colors.textSecondary}
        value={text}
        onChangeText={setText}
        onSelectionChange={onSelectionChange}
        multiline
        maxLength={4000}
        onSubmitEditing={handleSend}
        onFocus={closeTray}
      />
      {text.trim().length === 0 && (
        <TouchableOpacity onPress={togglePlus} style={styles.inlineBtn} activeOpacity={0.7}>
          <Ionicons name="attach" size={22} color={colors.textSecondary} />
        </TouchableOpacity>
      )}
      {text.trim().length === 0 && (
        <TouchableOpacity onPress={handleCamera} style={styles.inlineBtn} activeOpacity={0.7}>
          <Ionicons name="camera-outline" size={22} color={colors.textSecondary} />
        </TouchableOpacity>
      )}
    </View>

    {text.trim().length > 0 ? (
      <TouchableOpacity
        style={[styles.actionBtn, { backgroundColor: colors.primary }]}
        onPress={handleSend}
        activeOpacity={0.8}
      >
        <Ionicons name="send" size={18} color={ON_PRIMARY} />
      </TouchableOpacity>
    ) : (
      <View {...recPan.panHandlers}>
        <View style={[styles.actionBtn, { backgroundColor: colors.primary }]}>
          <Ionicons name="mic" size={20} color={ON_PRIMARY} />
        </View>
      </View>
    )}
  </View>
  );
};
