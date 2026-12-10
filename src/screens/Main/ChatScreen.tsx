import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  NativeSyntheticEvent,
  TextInput,
  TextInputSelectionChangeEventData,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { useSelector, useDispatch } from 'react-redux';
import * as Haptics from 'expo-haptics';

import { useTheme } from '../../theme/ThemeContext';
import { RootState, AppDispatch } from '../../store';
import {
  loadMessagesThunk,
  loadOlderMessagesThunk,
  hydrateMessagesThunk,
  clearActiveMessages,
  mergeConversation,
  setActiveConversation,
  updateMessageStatus,
  markViewOnceOpened,
} from '../../store/slices/chatSlice';
import { hydrateTranslationsThunk } from '../../store/slices/translationSlice';
import { markViewOnceOpenedApi } from '../../services/api';
import { serverHasFeature } from '../../services/serverFeatures';
import { useContactName } from '../../hooks/useContactName';
import { AttachmentTray } from '../../components/AttachmentTray';
import { QuoteBar } from '../../components/QuoteBar';
import { MessageActionSheet } from '../../components/MessageActionSheet';
import { ForwardSheet } from '../../components/ForwardSheet';
import { ChatOverflowMenu } from '../../components/ChatOverflowMenu';
import { ReportSheet } from '../../components/ReportSheet';
import { EmojiPickerSheet } from '../../components/EmojiPickerSheet';
import { MediaViewerModal, MediaViewerItem } from '../../components/MediaViewerModal';
import {
  cryptoConvOf,
  hydrateMessageMedia,
  mediaMetaOf,
  Message,
  refreshConversationThunk,
} from '../../store/slices/chatSlice';
import { CryptoConv, NO_CRYPTO, encryptionErrorText } from '../../services/conversationCrypto';
import { ConnectionBanner } from './chat/ConnectionBanner';
import { Outbox } from '../../services/outbox';
import { discardLocalMedia, downloadAndDecryptMedia } from '../../services/media';
import { insertAtSelection, Selection } from '../../utils/textInsert';
import { useCall } from '../../components/CallProvider';

import { usePeerKeyLookup } from '../../hooks/usePeerKeyLookup';
import { useChatSocket } from '../../hooks/useChatSocket';
import { useReadReceipts } from '../../hooks/useReadReceipts';
import { useMediaHydration } from '../../hooks/useMediaHydration';
import { useReplyContext } from '../../hooks/useReplyContext';
import { useStopVoiceOnUnmount } from '../../hooks/useVoicePlayback';
import { useMediaSender } from '../../hooks/useMediaSender';
import { useTextSender } from '../../hooks/useTextSender';
import { useMediaPicker } from '../../hooks/useMediaPicker';
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder';
import { useMessageActions } from '../../hooks/useMessageActions';
import { useMessageTranslation } from '../../hooks/useMessageTranslation';
import { useChatSafety } from '../../hooks/useChatSafety';
import { useMemberSafety } from '../../hooks/useMemberSafety';

import { ChatHeader } from './chat/ChatHeader';
import { MessageList } from './chat/MessageList';
import { ChatComposer } from './chat/ChatComposer';
import { RecordingBar } from './chat/RecordingBar';
import { PreviewBar } from './chat/PreviewBar';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

type ChatScreenParams = {
  ChatScreen: {
    conversationId: string;
    contactName: string;
    contactPrivateNumber: string;
    isSelfChat?: boolean;
    contactPublicKey?: string | null;
    isGroup?: boolean;
  };
};

export const ChatScreen = () => {
  const { colors, isDark } = useTheme();
  const { t } = useTranslation();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<ChatScreenParams, 'ChatScreen'>>();
  const dispatch = useDispatch<AppDispatch>();
  const { bottom: bottomInset } = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((s) => s.isVisible);

  const {
    conversationId,
    contactName,
    contactPrivateNumber,
    isSelfChat,
    contactPublicKey: initialPeerKey,
    isGroup: isGroupParam,
  } = route.params;

  const userId = useSelector((s: RootState) => s.auth.userId);
  const privateNumber = useSelector((s: RootState) => s.auth.privateNumber);
  const displayName = useSelector((s: RootState) => s.auth.displayName);
  const messages = useSelector((s: RootState) => s.chat.activeMessages);
  const messagesCursor = useSelector((s: RootState) => s.chat.messagesCursor);
  const loadingOlder = useSelector((s: RootState) => s.chat.loadingOlder);
  const peerPresence = useSelector((s: RootState) => s.chat.peerPresence);
  // Peer avatar comes from the cached conversation (no need to thread through
  // navigation params); falls back to initials when the chat isn't listed yet.
  const conv = useSelector((s: RootState) =>
    s.chat.conversations.find((c) => c.id === conversationId),
  );

  const isGroup = !!(isGroupParam || conv?.isGroup);
  // Group name can change while open (rename) — prefer the live value.
  // 1:1: the user's own name for this contact wins over the contact's name.
  const shownContactName = useContactName(isGroup || isSelfChat ? null : contactPrivateNumber, contactName);
  const chatTitle = isGroup ? conv?.contactName || contactName : shownContactName;

  const senderId = userId || privateNumber || 'local';
  const firstName = isGroup ? chatTitle : (contactName || '').split(' ')[0] || t('chat.there');

  const { startOutgoingCall } = useCall();
  const handleCallPress = () => {
    if (isSelfChat) return;
    if (isGroup) {
      Alert.alert(t('chat.groupCallTitle'), t('chat.groupCallBody'));
      return;
    }
    void startOutgoingCall({ name: contactName, number: contactPrivateNumber, conversationId });
  };
  const openGroupInfo = () => navigation.navigate('GroupInfo', { conversationId });
  const openContactInfo = () =>
    navigation.navigate('ContactInfo', { conversationId, contactName, contactPrivateNumber });

  // Groups opened from a push / before the list loaded have no member list
  // yet — fetch it (needed to encrypt and to label senders).
  useEffect(() => {
    if (isGroup && !conv?.members?.length) void dispatch(refreshConversationThunk(conversationId));
  }, [isGroup, conversationId, conv?.members?.length, dispatch]);

  // Attachment tray
  const [trayOpen, setTrayOpen] = useState(false);
  const closeTray = () => { if (!trayOpen) return; setTrayOpen(false); };
  const togglePlus = () => {
    Haptics.selectionAsync().catch(() => {});
    if (trayOpen) { closeTray(); } else { Keyboard.dismiss(); setTrayOpen(true); }
  };

  const textInputRef = useRef<TextInput>(null);

  // Emoji picker: either inserting into the composer, or reacting to a
  // specific message (opened from the "+" in the long-press reaction strip).
  const [emojiTarget, setEmojiTarget] = useState<
    null | { kind: 'composer' } | { kind: 'reaction'; message: Message }
  >(null);
  const selectionRef = useRef<Selection | null>(null);

  // Full-screen media viewer (tap on an image bubble).
  const [viewerItem, setViewerItem] = useState<MediaViewerItem | null>(null);
  const handleOpenMedia = (m: Message) => {
    const base = {
      key: m.id,
      title: m.senderId === senderId ? t('chat.you') : m.senderName || contactName,
      timestamp: m.timestamp,
      mime: m.mediaEnvelope?.mime,
    };
    if (m.type !== 'video') {
      if (m.mediaUri) setViewerItem({ ...base, kind: 'image', uri: m.mediaUri });
      return;
    }
    const poster = mediaMetaOf(m).poster;
    const posterUri = poster ? `data:image/jpeg;base64,${poster}` : undefined;
    if (m.mediaUri) {
      setViewerItem({ ...base, kind: 'video', uri: m.mediaUri, posterUri });
      return;
    }
    if (!m.mediaEnvelope) return;
    // Videos aren't auto-downloaded — fetch + decrypt now, poster meanwhile.
    setViewerItem({ ...base, kind: 'video', posterUri });
    downloadAndDecryptMedia(m.mediaEnvelope)
      .then((localUri) => {
        dispatch(hydrateMessageMedia({ messageId: m.id, localUri }));
        setViewerItem((cur) => (cur?.key === m.id ? { ...cur, uri: localUri } : cur));
      })
      .catch(() => {
        setViewerItem((cur) =>
          cur?.key === m.id ? { ...cur, error: t('media.videoLoadFailed') } : cur,
        );
      });
  };
  // View-once: download → tell the server it was opened (which wipes it for
  // everyone) → show it. Marking BEFORE showing means it can never be seen
  // twice, even if the app is killed mid-view. The decrypted file lives in
  // the separate view-once folder and is removed on close, when this screen
  // unmounts, and (for a crash / force-quit) by purgeViewOnceMedia at startup.
  const viewOnceUriRef = useRef<string | undefined>(undefined);
  useEffect(() => () => {
    void discardLocalMedia(viewOnceUriRef.current);
    viewOnceUriRef.current = undefined;
  }, []);
  const [openingViewOnce, setOpeningViewOnce] = useState(false);
  const handleOpenViewOnce = async (m: Message) => {
    if (openingViewOnce || !m.mediaEnvelope || m.openedAt) return;
    setOpeningViewOnce(true);
    let localUri: string | undefined;
    try {
      localUri = await downloadAndDecryptMedia(m.mediaEnvelope, { viewOnce: true });
      await markViewOnceOpenedApi(m.id);
    } catch {
      await discardLocalMedia(localUri);
      setOpeningViewOnce(false);
      Alert.alert(t('chat.couldNotOpen'), t('contacts.checkConnection'));
      return;
    }
    dispatch(markViewOnceOpened({ messageId: m.id, timestamp: new Date().toISOString() }));
    viewOnceUriRef.current = localUri;
    setViewerItem({
      key: m.id,
      kind: m.type === 'video' ? 'video' : 'image',
      uri: localUri,
      title: m.senderName || contactName,
      timestamp: m.timestamp,
      mime: m.mediaEnvelope.mime,
      viewOnce: true,
    });
    setOpeningViewOnce(false);
  };
  const closeViewer = () => {
    setViewerItem(null);
    const uri = viewOnceUriRef.current;
    viewOnceUriRef.current = undefined;
    if (uri) void discardLocalMedia(uri);
  };
  const handleSelectionChange = (
    e: NativeSyntheticEvent<TextInputSelectionChangeEventData>,
  ) => {
    selectionRef.current = e.nativeEvent.selection;
  };
  const openComposerEmoji = () => {
    Haptics.selectionAsync().catch(() => {});
    Keyboard.dismiss();
    closeTray();
    setEmojiTarget({ kind: 'composer' });
  };

  // Hooks — dependency order matches plan phases 1-3
  // 1:1 key lookup (skipped for self-chat and groups).
  const { peerPublicKey } = usePeerKeyLookup(
    contactPrivateNumber, isSelfChat || isGroup, initialPeerKey,
  );
  // How this chat encrypts/decrypts — 1:1 peer key or the group member list.
  const crypto: CryptoConv = useMemo(
    () => (isSelfChat ? NO_CRYPTO : cryptoConvOf(conv, peerPublicKey)),
    [isSelfChat, conv, peerPublicKey],
  );
  const cryptoRef = useRef<CryptoConv>(crypto);
  cryptoRef.current = crypto;
  const outboxRef = useRef<Outbox | null>(null);

  const { hydrateMediaFor } = useMediaHydration(dispatch, messages);
  const { socketRef, senderIdRef, ackedReadRef, connectionState } = useChatSocket(
    conversationId, isSelfChat, senderId, cryptoRef, outboxRef, dispatch, hydrateMediaFor,
    () => {
      Alert.alert(t('chat.removedFromGroupTitle'), t('chat.removedFromGroupBody'));
      navigation.goBack();
    },
  );
  if (!outboxRef.current) {
    outboxRef.current = new Outbox({
      conversationId,
      dispatch,
      socket: () => socketRef.current,
      crypto: () => cryptoRef.current,
    });
  }
  useReadReceipts(socketRef, messages, senderId, isSelfChat, ackedReadRef, isGroup);

  const { replyTo, handleReply, dismissReply } = useReplyContext(
    messages, senderId, displayName, isGroup ? '' : contactName, textInputRef,
  );
  useStopVoiceOnUnmount();
  const { sendMediaAsset } = useMediaSender(
    conversationId, senderId, contactPrivateNumber, isSelfChat, outboxRef, dispatch,
  );
  const { text, setText, handleSend } = useTextSender(
    conversationId, senderId, contactPrivateNumber, isSelfChat,
    outboxRef, dispatch, replyTo, dismissReply, messages,
  );
  // Ref mirror so several quick picks in a row each build on the latest text
  // (the picker stays open between picks; a render may not have landed yet).
  const textRef = useRef(text);
  textRef.current = text;
  const handleEmojiPicked = (emoji: string) => {
    if (emojiTarget?.kind === 'reaction') {
      actions.handleReact(emojiTarget.message, emoji);
      return;
    }
    const next = insertAtSelection(textRef.current, selectionRef.current, emoji, 4000);
    textRef.current = next.text;
    selectionRef.current = { start: next.cursor, end: next.cursor };
    setText(next.text);
  };
  const { handlePickFromGallery, handleCamera, handlePickFile, handlePickViewOnce } = useMediaPicker(
    sendMediaAsset, closeTray,
  );
  const recorder = useVoiceRecorder(sendMediaAsset, closeTray);
  const actions = useMessageActions(dispatch, senderId, socketRef);
  const translation = useMessageTranslation(
    actions.actionSheet?.message ?? null,
    actions.actionSheet?.isSent ?? false,
  );
  const safety = useChatSafety(
    contactPrivateNumber, contactName, conversationId, isSelfChat || isGroup, messages, senderId,
  );
  // Groups: report / block an individual member.
  const memberSafety = useMemberSafety(conversationId, messages, senderId);
  const targetOf = (m: Message) => ({ userId: m.senderId, name: m.senderName || t('chat.thisMember') });

  // Load message history once we can decrypt it: the peer key (1:1) or the
  // member list (groups). Member changes later don't reload history.
  const cryptoReady = isSelfChat
    ? true
    : isGroup
    ? (conv?.members?.length ?? 0) > 0
    : peerPublicKey !== null;
  useEffect(() => {
    if (!cryptoReady) return;
    dispatch(loadMessagesThunk({ conversationId, crypto: cryptoRef.current }));
  }, [conversationId, cryptoReady, dispatch]);

  // Older-history pagination: fired when the user scrolls to the top of the
  // thread. The thunk's own `condition` guards against double-fires and
  // no-ops once the full history is loaded (cursor null).
  const handleLoadOlder = () => {
    if (isSelfChat || !messagesCursor) return;
    dispatch(
      loadOlderMessagesThunk({
        conversationId,
        crypto: cryptoRef.current,
        before: messagesCursor,
      }),
    );
  };

  // Mark this conversation active while open so incoming message_notifications
  // don't bump its unread counter (and clear unread now that it's read). On
  // unmount, release it so future messages here count as unread again.
  useEffect(() => {
    dispatch(setActiveConversation(conversationId));
    dispatch(mergeConversation({ id: conversationId, patch: { unreadCount: 0, manualUnread: false } }));
    // Start this thread from a clean slate, then paint cached history instantly
    // while loadMessagesThunk fetches + decrypts the fresh page in the
    // background. (Self-chat is local SQLite — already fast, no cache needed.)
    if (!isSelfChat) {
      dispatch(clearActiveMessages());
      // Saved translations after the cached history, so the ones of messages
      // already known to be deleted are dropped.
      dispatch(hydrateMessagesThunk(conversationId)).finally(() =>
        dispatch(hydrateTranslationsThunk(conversationId)),
      );
    }
    return () => {
      dispatch(setActiveConversation(null));
    };
  }, [conversationId, dispatch, isSelfChat]);

  // "Not sent · Tap to retry": resend what the outbox still holds (works for
  // text and already-uploaded media); a text message can also be rebuilt
  // from the bubble after the outbox has forgotten it.
  const handleRetry = async (m: Message) => {
    const outbox = outboxRef.current;
    if (!outbox || m.status !== 'failed') return;
    if (await outbox.retry(m.id)) return;
    if (m.type !== 'text') {
      Alert.alert(t('chat.cantRetry'), t('chat.cantRetryBody'));
      return;
    }
    dispatch(updateMessageStatus({ id: m.id, status: 'sending', force: true }));
    try {
      await outbox.send(m.id, m.content, {
        message_type: 'text',
        reply_to_id: m.replyToId ?? undefined,
      });
    } catch (err) {
      dispatch(updateMessageStatus({ id: m.id, status: 'failed' }));
      Alert.alert(t('chat.messageNotSent'), encryptionErrorText(err, outbox.isGroup()));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.background }}>
        <ChatHeader
          contactName={chatTitle}
          contactPrivateNumber={contactPrivateNumber}
          contactProfilePictureKey={conv?.contactProfilePictureKey}
          isSelfChat={isSelfChat}
          displayName={displayName}
          colors={colors}
          onBack={() => navigation.goBack()}
          onCall={handleCallPress}
          onCallLongPress={() => { /* reserved */ }}
          // Groups: ⋮ opens group info (members, report/block, leave).
          onOverflow={isGroup ? openGroupInfo : () => safety.setMenuOpen(true)}
          presence={isGroup ? null : peerPresence}
          isGroup={isGroup}
          memberCount={conv?.members?.length}
          onOpenInfo={isGroup ? openGroupInfo : openContactInfo}
        />
      </SafeAreaView>

      {/* Keyboard avoidance uses react-native-keyboard-controller's KAV on both
          platforms. It reads the real keyboard frame from native code, so it
          works under SDK 54 edge-to-edge, where React Native's own
          Keyboard events are unreliable on Android. Before this, Android
          used the window "pan" mode, which pushed the header off-screen while
          typing; RN's KAV left a stale gap after dismissal, and a spacer
          sized from keyboardDidShow collapsed because the height could be 0.
          The bottom edge of this KAV is the screen bottom, so no
          keyboardVerticalOffset is needed. */}
      <ConnectionBanner state={connectionState} colors={colors} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <MessageList
          messages={messages}
          senderId={senderId}
          contactName={contactName}
          isGroup={isGroup}
          colors={colors}
          isSelfChat={isSelfChat}
          onReply={handleReply}
          onActionSheet={(m, isSent, rect) => actions.openActionSheet(m, isSent, rect)}
          onOpenMedia={handleOpenMedia}
          onRetry={handleRetry}
          onOpenViewOnce={handleOpenViewOnce}
          onLoadOlder={handleLoadOlder}
          loadingOlder={loadingOlder}
        />

        {recorder.recMode === 'preview' ? (
          <PreviewBar
            previewDuration={recorder.previewDuration}
            previewPlaying={recorder.previewPlaying}
            waveform={recorder.previewMeta.waveform}
            colors={colors}
            formatDuration={recorder.formatDuration}
            discardPreview={recorder.discardPreview}
            togglePreviewPlayback={recorder.togglePreviewPlayback}
            sendPreview={recorder.sendPreview}
          />
        ) : (
          <>
            {recorder.recMode === 'idle' && replyTo && (
              <QuoteBar replyTo={replyTo} onDismiss={dismissReply} />
            )}
            {recorder.recMode === 'recording' ? (
              <RecordingBar
                recordingDuration={recorder.recordingDuration}
                cancelDx={recorder.cancelDx}
                redDotPulse={recorder.redDotPulse}
                liveLevels={recorder.liveLevels}
                recPan={recorder.recPan}
                colors={colors}
                formatDuration={recorder.formatDuration}
                cancelRec={recorder.cancelRec}
              />
            ) : (
              <ChatComposer
                text={text}
                setText={setText}
                firstName={firstName}
                trayOpen={trayOpen}
                colors={colors}
                textInputRef={textInputRef}
                recPan={recorder.recPan}
                handleSend={handleSend}
                closeTray={closeTray}
                handleCamera={handleCamera}
                togglePlus={togglePlus}
                onEmojiPress={openComposerEmoji}
                onSelectionChange={handleSelectionChange}
              />
            )}
            <AttachmentTray
              open={trayOpen}
              onPickGallery={handlePickFromGallery}
              onPickCamera={handleCamera}
              onPickFile={handlePickFile}
              onStartVoice={recorder.startRec}
              // One-to-one chats only, and only when the server supports it.
              onPickViewOnce={
                !isSelfChat && !isGroup && serverHasFeature('view_once')
                  ? handlePickViewOnce
                  : undefined
              }
            />
          </>
        )}

        {/* The keyboard is handled by the KAV above, never by this spacer. It
            only reserves the home-indicator / nav-bar inset while the keyboard
            is closed, and collapses while it is open, because the keyboard
            already covers that area. */}
        <View
          style={{
            height: keyboardVisible ? 0 : bottomInset,
            backgroundColor: colors.background,
          }}
        />
      </KeyboardAvoidingView>

      <MessageActionSheet
        visible={!!actions.actionSheet}
        message={actions.actionSheet?.message ?? null}
        rect={actions.actionSheet?.rect ?? null}
        isSent={actions.actionSheet?.isSent ?? false}
        isDark={isDark}
        onDismiss={actions.closeActionSheet}
        onReply={() => actions.actionSheet && handleReply(actions.actionSheet.message)}
        onCopy={() => actions.actionSheet && actions.handleCopyText(actions.actionSheet.message)}
        translateItem={translation.menuItem}
        onTranslate={() => actions.actionSheet && translation.run(actions.actionSheet.message)}
        onForward={() => actions.actionSheet && actions.handleForward(actions.actionSheet.message)}
        onStar={() => actions.actionSheet && actions.handleStar(actions.actionSheet.message)}
        onDelete={() => actions.actionSheet && actions.handleDelete(actions.actionSheet.message)}
        onReact={(e) => actions.actionSheet && actions.handleReact(actions.actionSheet.message, e)}
        onReportSender={
          isGroup
            ? () => {
                const m = actions.actionSheet?.message;
                // After the sheet's Modal dismisses (iOS can't stack Modals).
                if (m) setTimeout(() => memberSafety.openReport(targetOf(m)), 300);
              }
            : undefined
        }
        onBlockSender={
          isGroup
            ? () => actions.actionSheet && memberSafety.blockMember(targetOf(actions.actionSheet.message))
            : undefined
        }
        onMoreReactions={() => {
          const target = actions.actionSheet?.message;
          if (!target) return;
          // Let the action-sheet Modal finish dismissing before presenting
          // the picker — iOS drops a Modal presented mid-dismiss.
          setTimeout(() => setEmojiTarget({ kind: 'reaction', message: target }), 300);
        }}
      />

      <MediaViewerModal item={viewerItem} onClose={closeViewer} />

      <EmojiPickerSheet
        open={emojiTarget !== null}
        multiple={emojiTarget?.kind === 'composer'}
        onClose={() => setEmojiTarget(null)}
        onPick={handleEmojiPicked}
      />

      <ForwardSheet
        visible={actions.forwardingMessage !== null}
        excludeIds={[conversationId]}
        onClose={() => actions.setForwardingMessage(null)}
        onPick={actions.performForward}
      />

      {/* Safety — block + report (Google Play UGC policy requirement). */}
      <ChatOverflowMenu
        visible={safety.menuOpen}
        contactName={contactName}
        isBlocked={safety.isBlocked}
        actionsEnabled={!!safety.peerUserId}
        onClose={() => safety.setMenuOpen(false)}
        onToggleBlock={safety.toggleBlock}
        onReport={safety.openReport}
      />

      {/* Groups: report one member (from the long-press menu). */}
      <ReportSheet
        visible={memberSafety.target !== null}
        contactName={memberSafety.target?.name ?? ''}
        availableEvidence={memberSafety.availableEvidence}
        submitting={memberSafety.submitting}
        onClose={memberSafety.closeReport}
        onSubmit={memberSafety.submitReport}
      />

      <ReportSheet
        visible={safety.reportOpen}
        contactName={contactName}
        availableEvidence={safety.availableEvidence}
        submitting={safety.submitting}
        onClose={() => safety.setReportOpen(false)}
        onSubmit={safety.submitReport}
      />
    </View>
  );
};
