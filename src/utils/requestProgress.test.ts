import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import type { DownloadingItem } from '@server/lib/downloadtracker';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getRequestProgress } from './requestProgress';

const now = new Date('2026-06-15T00:00:00Z');

const movie = (releaseDate: string, homeRelease?: string) =>
  ({
    title: 'Movie',
    status: 'Released',
    releaseDate,
    releases: {
      results: [
        {
          iso_3166_1: 'US',
          release_dates: [
            { type: 3, release_date: `${releaseDate}T00:00:00.000Z` },
            ...(homeRelease
              ? [{ type: 4, release_date: `${homeRelease}T00:00:00.000Z` }]
              : []),
          ],
        },
      ],
    },
  }) as unknown as MovieDetails;

const show = {
  name: 'Show',
  status: 'Returning Series',
  firstAirDate: '2020-01-01',
  seasons: [
    { seasonNumber: 1, airDate: '2020-01-01' },
    { seasonNumber: 2, airDate: '2026-09-01' },
  ],
} as unknown as TvDetails;

const download = (
  overrides: Partial<DownloadingItem> = {}
): DownloadingItem => ({
  mediaType: MediaType.MOVIE,
  externalId: 1,
  size: 1000,
  sizeLeft: 250,
  status: 'downloading',
  timeLeft: '00:05:00',
  estimatedCompletionTime: now,
  title: 'Movie',
  downloadId: 'a',
  ...overrides,
});

const movieStage = (
  status: MediaRequestStatus,
  mediaStatus: MediaStatus,
  downloadStatus: DownloadingItem[] = [],
  title = movie('2020-01-01')
) =>
  getRequestProgress({
    request: { status, is4k: false },
    media: { status: mediaStatus, downloadStatus },
    title,
    now,
  });

const { PENDING, APPROVED, DECLINED, FAILED } = MediaRequestStatus;

describe('getRequestProgress', () => {
  it('follows a movie from request to library', () => {
    const { PROCESSING, AVAILABLE } = MediaStatus;

    assert.equal(
      movieStage(PENDING, MediaStatus.PENDING).stage,
      'pendingApproval'
    );
    assert.equal(movieStage(APPROVED, PROCESSING).stage, 'searching');

    const downloading = movieStage(APPROVED, PROCESSING, [download()]);
    assert.equal(downloading.stage, 'downloading');
    assert.equal(downloading.percent, 75);

    assert.equal(
      movieStage(APPROVED, PROCESSING, [
        download({ status: 'completed', trackedDownloadState: 'importing' }),
      ]).stage,
      'importing'
    );
    assert.equal(movieStage(APPROVED, AVAILABLE).stage, 'available');
  });

  it('reports declined, failed and stuck requests', () => {
    const { PROCESSING } = MediaStatus;

    assert.equal(movieStage(DECLINED, PROCESSING).stage, 'declined');
    assert.equal(movieStage(FAILED, PROCESSING).stage, 'sendFailed');
    assert.equal(
      movieStage(APPROVED, PROCESSING, [download({ status: 'failed' })]).stage,
      'downloadFailed'
    );
    assert.equal(
      movieStage(APPROVED, PROCESSING, [
        download({ status: 'warning', trackedDownloadStatus: 'warning' }),
      ]).stage,
      'downloadStalled'
    );
    assert.equal(
      movieStage(APPROVED, PROCESSING, [
        download({
          status: 'completed',
          trackedDownloadStatus: 'warning',
          trackedDownloadState: 'importPending',
        }),
      ]).stage,
      'importFailed'
    );
  });

  it('waits for a home release while a movie is in cinemas', () => {
    const progress = (title: MovieDetails) =>
      movieStage(APPROVED, MediaStatus.PROCESSING, [], title);

    const dated = progress(movie('2026-06-01', '2026-08-01'));
    assert.equal(dated.stage, 'unreleased');
    assert.equal(dated.inCinemas, true);
    assert.equal(dated.releaseDate, '2026-08-01');
    assert.equal(dated.releaseType, 'digital');

    const undated = progress(movie('2026-06-01'));
    assert.equal(undated.stage, 'unreleased');
    assert.equal(undated.inCinemas, true);
    assert.equal(undated.releaseDate, undefined);

    // Long out of cinemas, and an old movie that is getting a reissue
    assert.equal(progress(movie('2025-12-01')).stage, 'searching');
    assert.equal(
      progress(movie('1975-06-20', '2026-08-01')).stage,
      'searching'
    );
  });

  it('uses only the requested season of a show', () => {
    const season = (seasonNumber: number) =>
      getRequestProgress({
        request: {
          status: APPROVED,
          is4k: false,
          seasons: [{ seasonNumber, status: APPROVED }],
        },
        media: {
          status: MediaStatus.PARTIALLY_AVAILABLE,
          seasons: [
            {
              seasonNumber: 1,
              status: MediaStatus.AVAILABLE,
              status4k: MediaStatus.UNKNOWN,
            },
            {
              seasonNumber: 2,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            },
          ],
        },
        title: show,
        now,
      });

    assert.equal(season(1).stage, 'available');
    assert.equal(season(2).stage, 'unreleased');
    assert.equal(season(2).releaseDate, '2026-09-01');
  });

  it('counts a season pack once', () => {
    const pack = download({ sizeLeft: 500 });

    assert.equal(
      movieStage(APPROVED, MediaStatus.PROCESSING, [
        pack,
        pack,
        download({ downloadId: 'b', sizeLeft: 0 }),
      ]).percent,
      75
    );
  });
});
