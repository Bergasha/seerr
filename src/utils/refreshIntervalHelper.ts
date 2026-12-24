import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { DownloadingItem } from '@server/lib/downloadtracker';

export const getRequestDownloadStatus = (
  downloadStatus: DownloadingItem[] | undefined,
  seasonNumbers: number[]
): DownloadingItem[] => {
  const items = downloadStatus ?? [];

  if (!seasonNumbers.length) {
    return items;
  }

  return items.filter(
    (item) => item.episode && seasonNumbers.includes(item.episode.seasonNumber)
  );
};

export const refreshIntervalHelper = (
  downloadItem: {
    downloadStatus: DownloadingItem[] | undefined;
    downloadStatus4k: DownloadingItem[] | undefined;
  },
  timer: number
) => {
  if (
    (downloadItem.downloadStatus ?? []).length > 0 ||
    (downloadItem.downloadStatus4k ?? []).length > 0
  ) {
    return timer;
  } else {
    return 0;
  }
};

export const mediaRefreshInterval = (
  media: Media | undefined,
  sawDownload: { current: boolean },
  timer: number
) => {
  if (
    refreshIntervalHelper(
      {
        downloadStatus: media?.downloadStatus,
        downloadStatus4k: media?.downloadStatus4k,
      },
      timer
    )
  ) {
    sawDownload.current = true;
    return timer;
  }

  // The queue empties before the media turns available, and briefly on every sync reset
  const processing = [media, ...(media?.seasons ?? [])].some(
    (item) =>
      item?.status === MediaStatus.PROCESSING ||
      item?.status4k === MediaStatus.PROCESSING
  );

  return sawDownload.current && processing ? timer : 0;
};

/**
 * Polls quickly while something downloads, and slowly while a request is open
 * so an approval, a started download or a finished one shows up by itself.
 */
export const requestRefreshInterval = (
  requests: Pick<MediaRequest, 'status'>[] | undefined,
  media: Pick<Media, 'downloadStatus' | 'downloadStatus4k'> | undefined,
  timer: number
) =>
  refreshIntervalHelper(
    {
      downloadStatus: media?.downloadStatus,
      downloadStatus4k: media?.downloadStatus4k,
    },
    timer
  ) ||
  (requests?.some(
    (request) =>
      request.status === MediaRequestStatus.PENDING ||
      request.status === MediaRequestStatus.APPROVED
  )
    ? timer * 4
    : 0);
