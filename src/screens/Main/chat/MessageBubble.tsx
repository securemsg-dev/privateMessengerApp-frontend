import React, { useCallback, useRef } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import { SwipeableMessage } from '../../../components/SwipeableMessage';
import { Message, mediaMetaOf } from '../../../store/slices/chatSlice';
import { bubbleSize } from '../../../utils/mediaSize';
import { formatDuration } from '../../../utils/waveform';
import { MEDIA_BUBBLE_WIDTH, ON_PRIMARY, styles } from './styles';
import { VoiceMessageBubble } from './VoiceMessageBubble';
import { TranslationBlock } from './TranslationBlock';
import { useTranslation } from 'react-i18next';
import i18n from '../../../i18n';

interface Colors {
  text: string;
  textSecondary: string;
  surface: string;
  border: string;
  primary: string;
  background: string;
  /** Accent tuned for text/icons on the background (falls back to primary). */
  accent?: string;
  error?: string;
  danger?: string;
}

interface Props {
  item: Message;
  index: number;
  isMine: boolean;
  senderId: string;
  contactName: string;
  /** Group chat bubble rules (sender label, no read ticks). */
  isGroup?: boolean;
  /** First message in a run from this sender → show their name. */
  showSenderName?: boolean;
  colors: Colors;
  messages: Message[];
  onLongPress: (m: Message, isSent: boolean, node: View) => void;
  onReply: (m: Message) => void;
  /** Tap on a downloaded image → full-screen viewer. */
  onOpenMedia: (m: Message) => void;
  /** Tap on a "Not sent" message → try sending it again. */
  onRetry?: (m: Message) => void;
  /** Tap on an unopened view-once photo/video I received. */
  onOpenViewOnce?: (m: Message) => void;
}

/** Tick + label under my own messages, one per delivery state. */
const STATUS_UI: Record<
  Message['status'],
  { icon: React.ComponentProps<typeof Ionicons>['name']; label: string }
> = {
  sending: { icon: 'time-outline', label: 'chat.statusSending' },
  sent: { icon: 'checkmark', label: 'chat.statusSent' },
  delivered: { icon: 'checkmark-done', label: 'chat.statusDelivered' },
  read: { icon: 'checkmark-done', label: 'chat.statusRead' },
  failed: { icon: 'alert-circle-outline', label: 'chat.statusNotSent' },
};

const formatBubbleTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });

const sameDay = (a?: string, b?: string) => {
  if (!a || !b) return false;
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
};

/** Stable per-sender label colour in groups. */
const SENDER_COLORS = ['#e17055', '#0984e3', '#00a085', '#d63384', '#6c5ce7', '#e1a400', '#16a2b8', '#c0392b'];
export const senderColor = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return SENDER_COLORS[Math.abs(h) % SENDER_COLORS.length];
};

const DaySeparator = ({ label, colors }: { label: string; colors: Colors }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.dayWrap}>
      <Text style={[styles.dayLabel, { color: colors.textSecondary }]}>
        {t('chat.daySeparator', { day: label })}
      </Text>
    </View>
  );
};

export const MessageBubble = React.memo(
  ({
    item,
    index,
    isMine,
    senderId,
    contactName,
    isGroup,
    showSenderName,
    colors,
    messages,
    onLongPress,
    onReply,
    onOpenMedia,
    onRetry,
    onOpenViewOnce,
  }: Props) => {
    const { t } = useTranslation();
    const bubbleColor = isMine ? colors.primary : colors.surface;
    const textColor = isMine ? ON_PRIMARY : colors.text;

    // `index` is the position in the inverted list, so the chronologically
    // PREVIOUS message is index + 1. The day label goes above the first
    // message of each day.
    const prev = messages[messages.length - 2 - index];
    const showDay = !prev || !sameDay(item.timestamp, prev.timestamp);

    const dayLabel = (() => {
      if (!showDay) return null;
      const d = new Date(item.timestamp);
      const now = new Date();
      if (sameDay(item.timestamp, now.toISOString())) return t('chat.today');
      const yesterday = new Date(now.getTime() - 86400000);
      if (sameDay(item.timestamp, yesterday.toISOString())) return t('chat.yesterday');
      return d.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' }).toUpperCase();
    })();

    const replyPreview =
      item.replyPreview ??
      (item.replyToId ? messages.find((m) => m.id === item.replyToId) : null);

    const bubbleNodeRef = useRef<View | null>(null);
    const handleLongPress = useCallback(() => {
      if (!bubbleNodeRef.current) return;
      bubbleNodeRef.current.measureInWindow((x, y, width, height) => {
        onLongPress(item, isMine, { x, y, width, height } as unknown as View);
      });
    }, [item, isMine, onLongPress]);

    const renderContent = () => {
      if (item.deletedAt) {
        const wipedByMe = item.deletedBy === senderId;
        return (
          <Text
            style={[
              styles.bubbleTombstone,
              { color: isMine ? 'rgba(255,255,255,0.75)' : colors.textSecondary },
            ]}
          >
            🗑  {wipedByMe ? t('chat.youDeletedMessage') : t('chat.messageWasDeleted')}
          </Text>
        );
      }
      if (item.viewOnce) {
        // View-once photo/video: never a preview, just what it is and whether
        // it has been opened.
        const opened = !!item.openedAt;
        const fg = isMine ? ON_PRIMARY : colors.text;
        const dim = isMine ? 'rgba(255,255,255,0.75)' : colors.textSecondary;
        const tone = opened ? dim : fg;
        const hint = opened
          ? null
          : !isMine && item.mediaEnvelope
          ? t('chat.tapToViewOnce')
          : t('chat.viewOnce');
        return (
          <View style={styles.viewOnceRow}>
            <View
              style={[
                styles.viewOnceBadge,
                { borderColor: tone, borderStyle: opened ? 'solid' : 'dashed' },
              ]}
            >
              <Text style={[styles.viewOnceBadgeText, { color: tone }]}>1</Text>
            </View>
            <View>
              <Text style={[styles.bubbleText, { color: tone, fontWeight: '600' }]}>
                {opened ? t('chat.opened') : item.type === 'video' ? t('chat.video') : t('chat.photo')}
              </Text>
              {hint && <Text style={[styles.viewOnceHint, { color: dim }]}>{hint}</Text>}
            </View>
          </View>
        );
      }
      if (item.type === 'image' && (item.mediaUri || item.mediaEnvelope)) {
        // Real aspect ratio (from the envelope) so the bubble doesn't jump
        // when the photo arrives; a sized placeholder while it downloads.
        const meta = mediaMetaOf(item);
        const size = bubbleSize(meta.w, meta.h, MEDIA_BUBBLE_WIDTH);
        return item.mediaUri ? (
          <Image
            source={{ uri: item.mediaUri }}
            style={[styles.mediaBubbleImage, size]}
            resizeMode="cover"
          />
        ) : (
          <View
            style={[
              styles.mediaPlaceholder,
              size,
              { backgroundColor: colors.border },
            ]}
          >
            <ActivityIndicator color={colors.primary} />
          </View>
        );
      }
      if (item.type === 'video' && (item.mediaUri || item.mediaEnvelope)) {
        // Poster frame from the envelope; the video itself downloads on tap.
        const meta = mediaMetaOf(item);
        const size = bubbleSize(meta.w, meta.h, MEDIA_BUBBLE_WIDTH);
        return (
          <View style={[styles.videoBubble, size]}>
            {meta.poster ? (
              <Image
                source={{ uri: `data:image/jpeg;base64,${meta.poster}` }}
                style={[styles.mediaBubbleImage, size]}
                resizeMode="cover"
              />
            ) : (
              <View style={[size, { backgroundColor: '#1c1c1e' }]} />
            )}
            <View style={styles.videoPlayOverlay}>
              <Ionicons name="play-circle" size={44} color="rgba(255,255,255,0.92)" />
            </View>
            {!!meta.durationMs && (
              <View style={styles.videoDurationPill}>
                <Ionicons name="videocam" size={11} color="#fff" />
                <Text style={styles.videoDurationText}>{formatDuration(meta.durationMs)}</Text>
              </View>
            )}
          </View>
        );
      }
      if (item.type === 'voice' && (item.mediaUri || item.mediaEnvelope)) {
        return (
          <VoiceMessageBubble
            item={item}
            isMine={isMine}
            colors={colors}
            onLongPress={handleLongPress}
          />
        );
      }
      if (item.type === 'document') {
        const filename = item.mediaUri
          ? decodeURIComponent(item.mediaUri.split('/').pop() ?? t('chat.document'))
          : item.content;
        const isLoading = !item.mediaUri && !!item.mediaEnvelope;
        const handleOpenDoc = async () => {
          if (!item.mediaUri) return;
          const canShare = await Sharing.isAvailableAsync();
          if (canShare) await Sharing.shareAsync(item.mediaUri);
        };
        return (
          <TouchableOpacity
            style={[
              styles.voiceBubble,
              { minWidth: 180, paddingRight: 12 },
            ]}
            onPress={handleOpenDoc}
            activeOpacity={item.mediaUri ? 0.7 : 1}
            disabled={!item.mediaUri}
          >
            <View
              style={[
                styles.voicePlayBtn,
                {
                  backgroundColor: isMine
                    ? 'rgba(255,255,255,0.25)'
                    : colors.primary + '22',
                },
              ]}
            >
              {isLoading ? (
                <ActivityIndicator size="small" color={isMine ? ON_PRIMARY : colors.primary} />
              ) : (
                <Ionicons
                  name="document-text"
                  size={20}
                  color={isMine ? ON_PRIMARY : colors.primary}
                />
              )}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text
                numberOfLines={2}
                style={[styles.bubbleText, { color: textColor, fontSize: 13, lineHeight: 17 }]}
              >
                {filename}
              </Text>
              <Text
                style={[
                  styles.voiceDuration,
                  { color: isMine ? 'rgba(255,255,255,0.7)' : colors.textSecondary },
                ]}
              >
                {isLoading ? t('chat.downloading') : item.mediaUri ? t('chat.tapToOpen') : t('chat.unavailable')}
              </Text>
            </View>
          </TouchableOpacity>
        );
      }
      return <Text style={[styles.bubbleText, { color: textColor }]}>{item.content}</Text>;
    };

    // Group events ("Alice added Bob"): a centred line, no bubble/actions.
    if (item.type === 'system') {
      return (
        <View>
          {showDay && dayLabel && <DaySeparator label={dayLabel} colors={colors} />}
          <View style={styles.systemWrap}>
            <Text style={[styles.systemText, { color: colors.textSecondary, backgroundColor: colors.surface }]}>
              {item.content}
            </Text>
          </View>
        </View>
      );
    }

    const bareMedia =
      (item.type === 'image' || item.type === 'video') &&
      !item.deletedAt &&
      !item.viewOnce &&
      !replyPreview &&
      !!(item.mediaUri || item.mediaEnvelope);
    const failed = isMine && item.status === 'failed';
    // Groups have no per-member delivered/read ticks: show only what the
    // sender can act on (still sending / not sent).
    const showStatus =
      isMine && (!isGroup || item.status === 'failed' || item.status === 'sending');
    const statusUi = STATUS_UI[item.status] ?? STATUS_UI.sent;
    const statusColor = failed
      ? colors.danger ?? colors.error ?? '#e74c3c'
      : item.status === 'read'
      ? colors.accent ?? colors.primary
      : colors.textSecondary;

    return (
      <View>
        {showDay && dayLabel && <DaySeparator label={dayLabel} colors={colors} />}
        {showSenderName && (
          <Text
            numberOfLines={1}
            style={[styles.senderLabel, { color: senderColor(item.senderId) }]}
          >
            {item.senderName || t('chat.member')}
          </Text>
        )}
        <SwipeableMessage isSent={isMine} onReply={() => onReply(item)}>
          <Pressable
            ref={(node) => {
              bubbleNodeRef.current = node as unknown as View | null;
            }}
            onLongPress={handleLongPress}
            delayLongPress={600}
            // Tap-to-view lives on this outer Pressable (not a nested one) so
            // long-press still reaches the action sheet.
            onPress={
              item.deletedAt
                ? undefined
                : item.viewOnce
                ? // Only the recipient can open it, and only once.
                  !isMine && !item.openedAt && item.mediaEnvelope && onOpenViewOnce
                  ? () => onOpenViewOnce(item)
                  : undefined
                : (item.type === 'image' && item.mediaUri) ||
                  (item.type === 'video' && (item.mediaUri || item.mediaEnvelope))
                ? () => onOpenMedia(item)
                : undefined
            }
            style={[
              styles.bubble,
              { backgroundColor: bubbleColor },
              isMine ? styles.bubbleTailSent : styles.bubbleTailReceived,
              (item.type === 'image' || item.type === 'video') && styles.mediaBubbleContainer,
              // A photo / video on its own is shown bare — no coloured frame
              // behind it. (With a reply quote the bubble stays, to hold it.)
              bareMedia && styles.bareMediaBubble,
            ]}
          >
            {!item.deletedAt && replyPreview && (
              <View
                style={[
                  styles.replyQuote,
                  {
                    borderLeftColor: isMine ? 'rgba(255,255,255,0.6)' : colors.primary,
                    backgroundColor: isMine ? 'rgba(255,255,255,0.12)' : colors.background,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyQuoteAuthor,
                    { color: isMine ? 'rgba(255,255,255,0.85)' : colors.primary },
                  ]}
                >
                  {replyPreview.senderId === senderId
                    ? t('chat.you')
                    : isGroup
                    ? replyPreview.senderName || t('chat.member')
                    : contactName}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[
                    styles.replyQuoteText,
                    { color: isMine ? 'rgba(255,255,255,0.8)' : colors.textSecondary },
                  ]}
                >
                  {replyPreview.type === 'voice'
                    ? t('preview.voice')
                    : replyPreview.type === 'image'
                    ? t('preview.photo')
                    : replyPreview.type === 'video'
                    ? t('preview.video')
                    : replyPreview.type === 'document'
                    ? t('preview.document')
                    : replyPreview.content}
                </Text>
              </View>
            )}
            {renderContent()}
            {!isMine && item.type === 'text' && !item.deletedAt && (
              <TranslationBlock messageId={item.id} colors={colors} onLongPress={handleLongPress} />
            )}
          </Pressable>
        </SwipeableMessage>

        {!item.deletedAt && (item.reactions.length > 0 || item.isStarred) && (
          <View
            style={[
              styles.reactionRow,
              isMine ? styles.metaRight : styles.metaLeft,
            ]}
          >
            {item.isStarred && (
              <View
                style={[
                  styles.reactionBadge,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Ionicons name="star" size={11} color={colors.primary} />
              </View>
            )}
            {item.reactions.map((r) => (
              <View
                key={r.emoji}
                style={[
                  styles.reactionBadge,
                  {
                    backgroundColor: r.byMe ? colors.primary : colors.surface,
                    borderColor: r.byMe ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text style={styles.reactionBadgeText}>{r.emoji}</Text>
                {r.count > 1 && (
                  <Text
                    style={[
                      styles.reactionCount,
                      { color: r.byMe ? '#ffffff' : colors.textSecondary },
                    ]}
                  >
                    {r.count}
                  </Text>
                )}
              </View>
            ))}
          </View>
        )}

        <View style={[styles.metaRow, isMine ? styles.metaRight : styles.metaLeft]}>
          {failed && onRetry ? (
            <TouchableOpacity
              onPress={() => onRetry(item)}
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel={t('chat.notSentA11y')}
              style={styles.statusRow}
            >
              <Ionicons name={statusUi.icon} size={13} color={statusColor} />
              <Text style={[styles.metaText, { color: statusColor }]}>
                {t('chat.notSentRetry')}
              </Text>
            </TouchableOpacity>
          ) : (
            <View
              style={styles.statusRow}
              accessible
              accessibilityLabel={
                showStatus
                  ? `${formatBubbleTime(item.timestamp)}, ${t(statusUi.label)}`
                  : formatBubbleTime(item.timestamp)
              }
            >
              <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                {item.status === 'sending' && isMine ? '' : formatBubbleTime(item.timestamp)}
              </Text>
              {showStatus && (
                <>
                  <Ionicons name={statusUi.icon} size={13} color={statusColor} />
                  <Text style={[styles.metaText, { color: statusColor }]}>{t(statusUi.label)}</Text>
                </>
              )}
            </View>
          )}
        </View>
      </View>
    );
  },
);
