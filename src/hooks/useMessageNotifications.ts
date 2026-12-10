import { useEffect, useRef } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { useDispatch, useStore } from 'react-redux';

import { AppDispatch, RootState } from '../store';
import {
  applyMessageNotification,
  cryptoConvOf,
  loadConversationsThunk,
  markConversationsStale,
  MessageType,
  refreshConversationThunk,
} from '../store/slices/chatSlice';
import { parseMediaEnvelope } from '../services/crypto';
import { decryptFor } from '../services/conversationCrypto';
import { voicePreviewText } from '../utils/waveform';
import { userSocketBus } from '../services/userSocketBus';
import i18n from '../i18n';

/** Short, list-friendly preview for non-text messages (payload is encrypted
 *  media, so there's nothing to decrypt into readable text). */
function previewForType(messageType: MessageType): string | null {
  switch (messageType) {
    case 'image':
      return i18n.t('preview.photo');
    case 'video':
      return i18n.t('preview.video');
    case 'voice':
      return i18n.t('preview.voice');
    case 'document':
      return i18n.t('preview.document');
    default:
      return null; // text — decrypt the payload instead
  }
}

/**
 * Subscribes to live `message_notification` frames arriving on the per-user
 * socket and keeps the conversation list current — reordering, refreshing the
 * last-message preview, and bumping unread — even when the user isn't in that
 * chat. Mount once under the Redux provider (e.g. in RootNavigator).
 */
export function useMessageNotifications() {
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  // Debounce list refreshes for notifications about unknown conversations.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsubscribe = userSocketBus.subscribe((event) => {
      // The socket dropped and came back: anything sent in the gap was
      // missed, so the chat list re-fetches (now if on screen, else when shown).
      if (event.type === 'user_socket_reconnected') {
        dispatch(markConversationsStale());
        return;
      }
      // Group membership/name changed, or we were added/removed: refetch
      // that one conversation (it drops out of the list if we lost access).
      if (event.type === 'conversation_update') {
        const id = String(event.conversation_id ?? '');
        if (id) void dispatch(refreshConversationThunk(id));
        return;
      }
      if (event.type !== 'message_notification') return;

      const conversationId = String(event.conversation_id ?? '');
      if (!conversationId) return;
      const messageType = (event.message_type as MessageType) || 'text';
      const timestamp = String(event.timestamp ?? new Date().toISOString());
      const encryptedPayload = String(event.encrypted_payload ?? '');

      const conv = store
        .getState()
        .chat.conversations.find((c) => c.id === conversationId);

      // Unknown conversation (e.g. someone started a new chat) — pull the
      // list from the server, debounced so a burst collapses into one fetch.
      if (!conv) {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => {
          dispatch(loadConversationsThunk());
        }, 400);
        return;
      }

      const senderId = String(event.sender_id ?? '');
      void (async () => {
        const myUserId = store.getState().auth.userId;
        // 1:1 → peer key; groups → the sender's key from the event (or the
        // member list); system lines → described, not decrypted.
        const decrypt = () =>
          decryptFor(
            cryptoConvOf(conv),
            {
              payload: encryptedPayload,
              messageType,
              senderId,
              senderPublicKey: (event.sender_public_key as string | undefined) ?? null,
            },
            myUserId,
          );
        let preview: string;
        if (messageType === 'voice') {
          // Decrypt the envelope just to read the duration for "🎤 Voice · 0:12".
          preview = voicePreviewText(parseMediaEnvelope(await decrypt())?.durationMs);
        } else {
          preview = previewForType(messageType) ?? (await decrypt());
        }
        dispatch(
          applyMessageNotification({
            conversationId,
            preview,
            messageType,
            timestamp,
            senderId,
            senderName: (event.sender_name as string | undefined) ?? null,
          }),
        );
      })();
    });

    return () => {
      unsubscribe();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [dispatch, store]);

  // Back from a real stay in the background: the OS may have paused the app
  // while the socket still looked open, so frames could have been lost
  // without a reconnect. Short trips (photo picker, permission prompt)
  // don't count.
  useEffect(() => {
    let backgroundedAt: number | null = null;
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'background') {
        backgroundedAt = Date.now();
      } else if (next === 'active' && backgroundedAt !== null) {
        if (Date.now() - backgroundedAt >= BACKGROUND_RESYNC_MS) dispatch(markConversationsStale());
        backgroundedAt = null;
      }
    });
    return () => sub.remove();
  }, [dispatch]);
}

/** Time in the background after which the chat list re-syncs on return. */
export const BACKGROUND_RESYNC_MS = 15 * 1000;
