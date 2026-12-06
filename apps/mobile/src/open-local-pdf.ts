import {ApiError} from './api';
import {cacheDirectory, deleteAsync, downloadAsync} from 'expo-file-system/legacy';
import {Platform} from 'react-native';
import {getContentUriAsync} from 'expo-file-system/legacy';
import {startActivityAsync} from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';

export async function openLocalPdf(fileUri: string): Promise<void> {
  const mimeType = 'application/pdf';
  if (Platform.OS === 'android') {
    const contentUri = await getContentUriAsync(fileUri);
    const grantReadUriPermission = 1;
    try {
      await startActivityAsync('android.intent.action.VIEW', {
        data: contentUri, type: mimeType, flags: grantReadUriPermission,
      });
    } catch {
      throw new Error('The PDF is saved on this device. Install a PDF viewer to open it.');
    }
    return;
  }

  if (!await Sharing.isAvailableAsync()) {
    throw new Error('The PDF is saved on this device. A document viewer is unavailable.');
  }
  await Sharing.shareAsync(fileUri, {mimeType});
}

export async function openRemotePdf(url: string, headers: Record<string, string>) {
  if (!cacheDirectory) throw new Error('Temporary device storage is unavailable.');
  const uri = `${cacheDirectory}catalogue-preview-${Date.now()}.pdf`;
  try {
    const result = await downloadAsync(url, uri, {headers});
    if (result.status !== 200) throw new ApiError('Could not open this catalogue.', result.status);
    await openLocalPdf(uri);
  } catch (error) {
    await deleteAsync(uri, {idempotent: true});
    throw error;
  }
}
