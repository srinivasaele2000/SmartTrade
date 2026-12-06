import {ApiError} from './api';
import {storedWebFile} from './local-files.web';

export async function openLocalPdf(uri: string) {
  const {blob, record} = await storedWebFile(uri);
  showDocument(blob, record.displayName, record.mimeType);
}

export async function openRemotePdf(url: string, headers: Record<string, string>) {
  // Reserve the tab during the button press, while the browser still allows it.
  const viewer = window.open('', '_blank');
  if (viewer) viewer.opener = null;
  try {
    const response = await fetch(url, {headers, redirect: 'error'});
    if (!response.ok) throw new ApiError('Could not open this catalogue.', response.status);
    const blob = await response.blob();
    if (blob.type.split(';')[0] !== 'application/pdf' || !blob.size) throw new Error('The catalogue PDF is unavailable.');
    showDocument(blob, 'catalogue.pdf', 'application/pdf', viewer);
  } catch (error) {
    viewer?.close();
    throw error;
  }
}

function showDocument(blob: Blob, name: string, mimeType: string, reservedViewer?: Window | null) {
  const url = URL.createObjectURL(blob);
  try {
    const previewable = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(mimeType);
    if (previewable) {
      const viewer = reservedViewer === undefined ? window.open('', '_blank') : reservedViewer;
      if (viewer && !viewer.closed) {
        viewer.opener = null;
        viewer.location.replace(url);
        return;
      }
    }
    // Browsers can block new tabs after an asynchronous download.
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
