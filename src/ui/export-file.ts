import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export type ExportOutcome = 'shared' | 'downloaded' | 'cancelled';

function downloadJson(fileName: string, contents: string): ExportOutcome {
  const blob = new Blob([contents], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Some WebViews need the URL to live until the download has started.
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}

function isCancelled(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

/**
 * Uses the native share sheet on Android, the Web Share API when the browser
 * supports files, and a normal Blob download everywhere else.
 */
export async function exportJsonFile(
  fileName: string,
  contents: string,
  title: string,
): Promise<ExportOutcome> {
  if (Capacitor.isNativePlatform()) {
    try {
      const result = await Filesystem.writeFile({
        path: fileName,
        data: contents,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      const canShare = await Share.canShare();
      if (canShare.value) {
        await Share.share({
          title,
          url: result.uri,
          dialogTitle: 'Export BandPulse setlists',
        });
        return 'shared';
      }
    } catch (error) {
      if (isCancelled(error)) return 'cancelled';
      // Fall through to the web download path; a browser shell may still
      // handle it even when the native share plugin is unavailable.
    }
  }

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined') {
    const file = new File([contents], fileName, { type: 'application/json' });
    const share = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
      share?: (data?: ShareData) => Promise<void>;
    };
    if (share.share && share.canShare?.({ files: [file] })) {
      try {
        await share.share({ files: [file], title });
        return 'shared';
      } catch (error) {
        if (isCancelled(error)) return 'cancelled';
        // Browsers can reject file sharing even when canShare returns true.
      }
    }
  }

  return downloadJson(fileName, contents);
}
