import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { withoutAppLock } from '../utils/appLockGuard';
import type { MediaMeta } from '../services/crypto';
import {
  MAX_VIDEO_BYTES,
  prepareImage,
  prepareVideo,
  VideoTooLargeError,
} from '../services/mediaPrep';
import i18n from '../i18n';

type SendMediaAsset = (
  uri: string,
  mime: string,
  type: 'image' | 'video' | 'voice' | 'document',
  meta?: MediaMeta,
  opts?: { viewOnce?: boolean },
) => Promise<void>;

export function useMediaPicker(
  sendMediaAsset: SendMediaAsset,
  closeTray: () => void,
) {
  /** Optimise (resize photos, poster for videos) then hand to the sender. */
  const sendPickedAsset = async (
    asset: ImagePicker.ImagePickerAsset,
    opts?: { viewOnce?: boolean },
  ) => {
    if (asset.type === 'video') {
      try {
        const v = await prepareVideo(asset);
        await sendMediaAsset(v.uri, v.mime, 'video', v.meta, opts);
      } catch (err) {
        if (err instanceof VideoTooLargeError) {
          const mb = (n: number) => Math.round(n / (1024 * 1024));
          Alert.alert(
            i18n.t('chat.videoTooLargeTitle'),
            i18n.t('chat.videoTooLargeBody', { max: mb(MAX_VIDEO_BYTES), size: mb(err.sizeBytes) }),
          );
          return;
        }
        throw err;
      }
      return;
    }
    const img = await prepareImage(asset.uri, asset.width, asset.height);
    await sendMediaAsset(img.uri, img.mime, 'image', img.meta, opts);
  };

  /** Pick a photo/video and send it as view-once (opens a single time). */
  const handlePickViewOnce = async () => {
    closeTray();
    const result = await withoutAppLock(() =>
      ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.8,
        videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      }),
    );
    if (result && !result.canceled && result.assets.length > 0) {
      await sendPickedAsset(result.assets[0], { viewOnce: true });
    }
  };

  const handlePickFromGallery = async () => {
    closeTray();
    // Uses the Android system photo picker (and iOS PHPicker), which grants
    // one-off access to the single item the user chooses — so no
    // READ_MEDIA_* runtime permission is requested. This is Google Play's
    // required pattern for apps that only pick media on demand.
    const result = await withoutAppLock(() =>
      ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.8,
        // iOS transcodes videos to 720p on pick (Android has no equivalent).
        videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      }),
    );
    if (result && !result.canceled && result.assets.length > 0) {
      await sendPickedAsset(result.assets[0]);
    }
  };

  const handleCamera = async () => {
    closeTray();
    const result = await withoutAppLock(async () => {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(i18n.t('chat.permissionNeeded'), i18n.t('chat.cameraPermission'));
        return null;
      }
      return ImagePicker.launchCameraAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.8,
        videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      });
    });
    if (result && !result.canceled && result.assets.length > 0) {
      await sendPickedAsset(result.assets[0]);
    }
  };

  const handlePickFile = async () => {
    closeTray();
    const result = await withoutAppLock(() =>
      DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      }),
    );
    if (!result.canceled && result.assets.length > 0) {
      const asset = result.assets[0];
      const mime = asset.mimeType ?? 'application/octet-stream';
      await sendMediaAsset(asset.uri, mime, 'document');
    }
  };

  return { handlePickFromGallery, handleCamera, handlePickFile, handlePickViewOnce };
}
