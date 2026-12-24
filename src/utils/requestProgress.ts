import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { DownloadingItem } from '@server/lib/downloadtracker';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { uniqBy } from 'lodash';
import { getRequestDownloadStatus } from './refreshIntervalHelper';

export type ProgressStepState =
  | 'done'
  | 'active'
  | 'waiting'
  | 'problem'
  | 'upcoming';

export type ProgressStage =
  | 'pendingApproval'
  | 'declined'
  | 'sendFailed'
  | 'unreleased'
  | 'searching'
  | 'downloading'
  | 'downloadStalled'
  | 'downloadFailed'
  | 'importFailed'
  | 'importing'
  | 'partial'
  | 'available'
  | 'removed';

export type ReleaseType = 'digital' | 'physical' | 'cinema' | 'air';

export interface RequestProgress {
  stage: ProgressStage;
  steps: {
    requested: ProgressStepState;
    approved: ProgressStepState;
    download: ProgressStepState;
    available: ProgressStepState;
  };
  /** Not out yet, which can also be true while approval is still pending */
  unreleased: boolean;
  /** Unreleased, but already showing in cinemas */
  inCinemas?: boolean;
  /** What it is waiting for, as YYYY-MM-DD, if a date is known */
  releaseDate?: string;
  releaseType?: ReleaseType;
  /** Overall download progress, 0-100 */
  percent?: number;
}

export type ProgressRequest = Pick<MediaRequest, 'status' | 'is4k'> & {
  seasons?: Pick<MediaRequest['seasons'][number], 'seasonNumber' | 'status'>[];
};

export type ProgressMedia = Partial<
  Pick<Media, 'status' | 'status4k' | 'downloadStatus' | 'downloadStatus4k'>
> & {
  seasons?: Pick<
    Media['seasons'][number],
    'seasonNumber' | 'status' | 'status4k'
  >[];
};

const isMovie = (title: MovieDetails | TvDetails): title is MovieDetails =>
  (title as MovieDetails).title !== undefined;

// TMDB release types: 2 and 3 are cinema, 4 to 6 are digital, physical and TV
const CINEMA_RELEASE_TYPES = [2, 3];
const DIGITAL_RELEASE_TYPE = 4;
const PHYSICAL_RELEASE_TYPE = 5;
const HOME_RELEASE_TYPES = [4, 5, 6];

// Past this, an upcoming home release is a reissue of something already out
const HOME_RELEASE_WINDOW_DAYS = 365;
// Radarr also assumes a movie is out at home this long after cinemas
const CINEMA_WINDOW_DAYS = 90;

interface Release {
  unreleased: boolean;
  inCinemas?: boolean;
  date?: string;
  type?: ReleaseType;
}

const toDay = (date: Date) => date.toISOString().slice(0, 10);

const getMovieRelease = (movie: MovieDetails, now: Date): Release => {
  const today = toDay(now);
  const daysAgo = (days: number) =>
    toDay(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));
  const releases = (movie.releases?.results ?? []).flatMap(
    (country) => country.release_dates
  );
  const firstRelease = (types: number[]) =>
    releases
      .filter((release) => types.includes(release.type))
      .map((release) => release.release_date.slice(0, 10))
      .sort()[0];

  const homeRelease = firstRelease(HOME_RELEASE_TYPES);
  const cinemaRelease = firstRelease(CINEMA_RELEASE_TYPES);
  const inCinemas = !!cinemaRelease && cinemaRelease <= today;

  if (
    homeRelease &&
    (!movie.releaseDate ||
      movie.releaseDate >= daysAgo(HOME_RELEASE_WINDOW_DAYS))
  ) {
    const digitalRelease = firstRelease([DIGITAL_RELEASE_TYPE]);

    return {
      unreleased: homeRelease > today,
      inCinemas,
      date: digitalRelease ?? homeRelease,
      type: digitalRelease
        ? 'digital'
        : firstRelease([PHYSICAL_RELEASE_TYPE])
          ? 'physical'
          : 'air',
    };
  }

  if (
    !homeRelease &&
    inCinemas &&
    cinemaRelease > daysAgo(CINEMA_WINDOW_DAYS)
  ) {
    return { unreleased: true, inCinemas };
  }

  return movie.releaseDate
    ? {
        unreleased: movie.releaseDate > today,
        date: movie.releaseDate,
        type: 'cinema',
      }
    : { unreleased: movie.status !== 'Released' };
};

const getRelease = (
  title: MovieDetails | TvDetails,
  seasonNumbers: number[],
  now: Date
): Release => {
  if (isMovie(title)) {
    return getMovieRelease(title, now);
  }

  const today = toDay(now);
  const airDates = title.seasons
    .filter((season) => seasonNumbers.includes(season.seasonNumber))
    .map((season) => season.airDate)
    .filter((airDate) => !!airDate)
    .sort();
  const date = airDates[0] ?? title.firstAirDate;

  // Without a date for the season, only a show that never aired is certain
  if (!airDates.length && date && date <= today) {
    return { unreleased: false };
  }

  return date
    ? { unreleased: date > today, date, type: 'air' }
    : { unreleased: ['Planned', 'In Production'].includes(title.status) };
};

const getPercent = (downloads: DownloadingItem[]): number => {
  // A season pack is listed once per episode, always with the same download id
  const unique = uniqBy(downloads, 'downloadId');
  const size = unique.reduce((sum, item) => sum + item.size, 0);
  const sizeLeft = unique.reduce((sum, item) => sum + item.sizeLeft, 0);

  return size > 0
    ? Math.max(0, Math.min(100, Math.floor(((size - sizeLeft) / size) * 100)))
    : 0;
};

const getDownloadStage = (item: DownloadingItem): ProgressStage => {
  const state = item.trackedDownloadState;
  const health = item.trackedDownloadStatus;

  if (
    item.status === 'failed' ||
    state === 'failed' ||
    state === 'failedPending'
  ) {
    return 'downloadFailed';
  }

  if (
    state === 'importBlocked' ||
    (state === 'importPending' && health !== undefined && health !== 'ok')
  ) {
    return 'importFailed';
  }

  if (
    state === 'importPending' ||
    state === 'importing' ||
    state === 'imported' ||
    item.status === 'completed'
  ) {
    return 'importing';
  }

  if (health === 'error' || health === 'warning' || item.status === 'warning') {
    return 'downloadStalled';
  }

  return 'downloading';
};

// The furthest an item can be behind without hiding one that still progresses
const DOWNLOAD_STAGE_ORDER: ProgressStage[] = [
  'downloading',
  'importing',
  'downloadStalled',
  'importFailed',
  'downloadFailed',
];

/**
 * Works out how far a request got, from data the request and title endpoints
 * already return. `sawDownload` tells that a download was seen before: the
 * queue empties a few minutes before the media server scan finds the files.
 */
export const getRequestProgress = ({
  request,
  media,
  title,
  sawDownload = false,
  now = new Date(),
}: {
  request: ProgressRequest;
  media: ProgressMedia;
  title: MovieDetails | TvDetails;
  sawDownload?: boolean;
  now?: Date;
}): RequestProgress => {
  const statusKey = request.is4k ? 'status4k' : 'status';
  const requestSeasons = isMovie(title) ? [] : (request.seasons ?? []);
  const seasonNumbers = requestSeasons.map((season) => season.seasonNumber);

  const statuses = requestSeasons.length
    ? requestSeasons.map(
        (season) =>
          media.seasons?.find((s) => s.seasonNumber === season.seasonNumber)?.[
            statusKey
          ] ??
          (season.status === MediaRequestStatus.COMPLETED
            ? MediaStatus.AVAILABLE
            : MediaStatus.UNKNOWN)
      )
    : [media[statusKey] ?? MediaStatus.UNKNOWN];

  const downloads = getRequestDownloadStatus(
    media[request.is4k ? 'downloadStatus4k' : 'downloadStatus'],
    seasonNumbers
  );
  const release = getRelease(title, seasonNumbers, now);

  const result = (
    stage: ProgressStage,
    approved: ProgressStepState,
    download: ProgressStepState,
    available: ProgressStepState,
    extra: Partial<RequestProgress> = {}
  ): RequestProgress => ({
    stage,
    steps: { requested: 'done', approved, download, available },
    unreleased: false,
    ...extra,
  });

  const unreleased = {
    unreleased: true,
    inCinemas: release.inCinemas,
    releaseDate: release.date,
    releaseType: release.type,
  };

  if (request.status === MediaRequestStatus.DECLINED) {
    return result('declined', 'problem', 'upcoming', 'upcoming');
  }

  if (request.status === MediaRequestStatus.PENDING) {
    return release.unreleased
      ? result('pendingApproval', 'active', 'waiting', 'upcoming', unreleased)
      : result('pendingApproval', 'active', 'upcoming', 'upcoming');
  }

  if (statuses.every((status) => status === MediaStatus.AVAILABLE)) {
    return result('available', 'done', 'done', 'done');
  }

  if (downloads.length > 0) {
    const stages = downloads.map(getDownloadStage);
    const stage =
      DOWNLOAD_STAGE_ORDER.find((s) => stages.includes(s)) ?? 'downloading';
    const percent = getPercent(downloads);

    switch (stage) {
      case 'importing':
        return result(stage, 'done', 'done', 'active');
      case 'importFailed':
        return result(stage, 'done', 'done', 'problem');
      case 'downloadFailed':
        return result(stage, 'done', 'problem', 'upcoming');
      case 'downloadStalled':
        return result(stage, 'done', 'waiting', 'upcoming', { percent });
      default:
        return result(stage, 'done', 'active', 'upcoming', { percent });
    }
  }

  if (request.status === MediaRequestStatus.FAILED) {
    return result('sendFailed', 'done', 'problem', 'upcoming');
  }

  if (statuses.every((status) => status === MediaStatus.DELETED)) {
    return result('removed', 'done', 'done', 'problem');
  }

  if (
    statuses.some(
      (status) =>
        status === MediaStatus.AVAILABLE ||
        status === MediaStatus.PARTIALLY_AVAILABLE
    )
  ) {
    return result('partial', 'done', 'done', 'active');
  }

  // Older requests can be completed without a matching library status
  if (request.status === MediaRequestStatus.COMPLETED) {
    return result('available', 'done', 'done', 'done');
  }

  if (sawDownload) {
    return result('importing', 'done', 'done', 'active');
  }

  if (release.unreleased) {
    return result('unreleased', 'done', 'waiting', 'upcoming', unreleased);
  }

  return result('searching', 'done', 'active', 'upcoming');
};
