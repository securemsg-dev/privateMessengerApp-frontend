import { MutableRefObject, useState } from 'react';
// eslint-disable-next-line @typescript-eslint/no-deprecated
import { Alert, Clipboard, Keyboard } from 'react-native';
import * as Haptics from 'expo-haptics';
import { AppDispatch } from '../store';
import {
  markMessageDeletedForEveryone,
  Message,
  removeMessage,
  setMessageStarred,
  upsertMessage,
} from '../store/slices/chatSlice';
import { Conversation, cryptoConvOf, refreshConversationThunk } from '../store/slices/chatSlice';
import { ChatSocket } from '../services/socket';
import { encryptFor } from '../services/conversationCrypto';
import { deleteMessageApi, starMessageApi, ApiError } from '../services/api';
import { BubbleRect } from '../components/MessageActionSheet';
import i18n from '../i18n';

interface ActionSheetState {
  message: Message;
  rect: BubbleRect;
  isSent: boolean;
}

export function useMessageActions(
  dispatch: AppDispatch,
  senderId: string,
  socketRef: MutableRefObject<ChatSocket | null>,
) {
  const [actionSheet, setActionSheet] = useState<ActionSheetState | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);

  const openActionSheet = (m: Message, isSent: boolean, rect: BubbleRect) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    Keyboard.dismiss();
    setActionSheet({ message: m, isSent, rect });
  };

  const closeActionSheet = () => setActionSheet(null);

  const handleCopyText = (m: Message) => {
    if (m.type !== 'text') return;
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    Clipboard.setString(m.content);
    Alert.alert(i18n.t('chat.copiedTitle'), i18n.t('chat.copiedBody'));
  };

  const handleStar = (m: Message) => {
    const next = !m.isStarred;
    dispatch(setMessageStarred({ messageId: m.id, starred: next }));
    starMessageApi(m.id, next).catch((err) => {
      dispatch(setMessageStarred({ messageId: m.id, starred: m.isStarred }));
      console.warn('[chat] star failed:', err);
    });
  };

  const handleDelete = (m: Message) => {
    const ageMs = Date.now() - new Date(m.timestamp).getTime();
    const canDeleteForEveryone =
      ageMs <= 24 * 60 * 60 * 1000 && m.senderId === senderId;

    const doDeleteForMe = async () => {
      dispatch(removeMessage({ messageId: m.id }));
      try {
        await deleteMessageApi(m.id, 'me');
      } catch (err) {
        dispatch(upsertMessage({ message: m }));
        Alert.alert(
          i18n.t('chat.couldNotDelete'),
          err instanceof ApiError ? err.detail : i18n.t('chat.tryLater'),
        );
      }
    };

    const doDeleteForEveryone = async () => {
      dispatch(
        markMessageDeletedForEveryone({
          messageId: m.id,
          byUserId: senderId,
          timestamp: new Date().toISOString(),
        }),
      );
      try {
        await deleteMessageApi(m.id, 'everyone');
      } catch (err) {
        dispatch(upsertMessage({ message: m }));
        Alert.alert(
          i18n.t('chat.couldNotDeleteEveryone'),
          err instanceof ApiError ? err.detail : i18n.t('chat.tryLater'),
        );
      }
    };

    const buttons: Array<{
      text: string;
      style?: 'default' | 'cancel' | 'destructive';
      onPress?: () => void;
    }> = [{ text: i18n.t('common.cancel'), style: 'cancel' }];
    if (canDeleteForEveryone) {
      buttons.push({ text: i18n.t('chat.deleteForEveryone'), style: 'destructive', onPress: doDeleteForEveryone });
    }
    buttons.push({ text: i18n.t('chat.deleteForMe'), style: 'destructive', onPress: doDeleteForMe });
    Alert.alert(i18n.t('chat.deleteMessageTitle'), i18n.t('chat.deleteMessageBody'), buttons);
  };

  const handleReact = (m: Message, emoji: string) => {
    socketRef.current?.send({ type: 'reaction', message_id: m.id, emoji });
  };

  const handleForward = (m: Message) => {
    if (m.deletedAt) {
      Alert.alert(i18n.t('chat.cantForward'), i18n.t('chat.cantForwardDeleted'));
      return;
    }
    if (m.type !== 'text') {
      Alert.alert(i18n.t('chat.cantForwardYet'), i18n.t('chat.cantForwardMedia'));
      return;
    }
    setForwardingMessage(m);
  };

  const performForward = async (target: Conversation) => {
    const m = forwardingMessage;
    if (!m) return;
    setForwardingMessage(null);
    // E2EE is mandatory — never forward in plaintext. Groups are encrypted
    // for a freshly fetched member list so the server accepts the frame.
    let payload: string;
    try {
      let dest = target;
      if (target.isGroup) {
        const res = await dispatch(refreshConversationThunk(target.id)).unwrap();
        if (!res.conversation) throw new Error('No longer a member');
        dest = res.conversation;
      }
      payload = await encryptFor(cryptoConvOf(dest), m.content);
    } catch (err) {
      Alert.alert(i18n.t('chat.couldNotForward'), i18n.t('chat.couldNotForwardBody'));
      console.warn('[forward] encrypt failed:', err);
      return;
    }
    const sock = new ChatSocket(target.id);
    sock.onState((state) => {
      if (state === 'open') {
        sock.send({ type: 'message', message_type: 'text', encrypted_payload: payload });
        setTimeout(() => sock.close(), 400);
      }
    });
    void sock.connect();
    Alert.alert(
      i18n.t('chat.forwardedTitle'),
      target.contactName ? i18n.t('chat.forwardedTo', { name: target.contactName }) : i18n.t('chat.forwardedToChat'),
    );
  };

  return {
    actionSheet,
    setActionSheet,
    openActionSheet,
    closeActionSheet,
    handleCopyText,
    handleStar,
    handleDelete,
    handleReact,
    handleForward,
    performForward,
    forwardingMessage,
    setForwardingMessage,
  };
}
