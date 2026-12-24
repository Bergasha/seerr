import useSettings from '@app/hooks/useSettings';
import defineMessages from '@app/utils/defineMessages';
import type {
  ProgressMedia,
  ProgressRequest,
  ProgressStepState,
} from '@app/utils/requestProgress';
import { getRequestProgress } from '@app/utils/requestProgress';
import {
  CheckIcon,
  ClockIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/solid';
import { MediaServerType } from '@server/constants/server';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.RequestProgress', {
  progress: 'Request progress',
  stepRequested: 'Requested',
  stepApproved: 'Approved',
  stepApproval: 'Approval',
  stepDeclined: 'Declined',
  stepDownload: 'Download',
  stepDownloading: 'Downloading',
  stepDownloaded: 'Downloaded',
  stepNotReleased: 'Not released',
  stepInCinemas: 'In cinemas',
  stepAvailable: 'On {mediaServerName}',
  stateDone: 'Done',
  stateActive: 'In progress',
  stateWaiting: 'Waiting',
  stateProblem: 'Problem',
  stateUpcoming: 'Not started',
  pendingApproval: 'Waiting for an admin to approve this request.',
  declined: 'An admin declined this request.',
  sendFailed: 'This request failed. An admin needs to retry it.',
  unreleased: 'Not released yet. No release date announced.',
  unreleasedDigital: 'Not released yet. Digital release: {date}.',
  unreleasedPhysical: 'Not released yet. Disc release: {date}.',
  unreleasedCinema:
    'Not released yet. In cinemas {date}, no digital release date announced.',
  unreleasedAir: 'Not released yet. First airs {date}.',
  inCinemas: 'Still in cinemas. No digital release date announced.',
  inCinemasDigital: 'Still in cinemas. Digital release: {date}.',
  inCinemasPhysical: 'Still in cinemas. Disc release: {date}.',
  searching: 'Looking for a download.',
  downloading: 'Downloading, {percent}% done.',
  downloadStalled: 'The download is stuck at {percent}%.',
  downloadFailed: 'The download failed.',
  importFailed:
    'Downloaded, but it could not be added to {mediaServerName}. An admin needs to check it.',
  importing: 'Downloaded. Adding it to {mediaServerName}.',
  partial:
    'Some episodes are ready to watch. The rest will be added when available.',
  available: 'Ready to watch on {mediaServerName}.',
  removed: 'This was removed from {mediaServerName}.',
});

const stateStyles: Record<ProgressStepState, string> = {
  done: 'border-green-500 bg-green-500 text-white',
  active: 'border-white bg-gray-800 text-white',
  waiting: 'border-yellow-500 bg-yellow-500 text-gray-900',
  problem: 'border-red-500 bg-red-500 text-white',
  upcoming: 'border-gray-500 bg-gray-800 text-gray-500',
};

const stateMessages = {
  done: messages.stateDone,
  active: messages.stateActive,
  waiting: messages.stateWaiting,
  problem: messages.stateProblem,
  upcoming: messages.stateUpcoming,
};

interface StepIconProps {
  state: ProgressStepState;
  compact: boolean;
}

const StepIcon = ({ state, compact }: StepIconProps) => {
  const iconSize = compact ? 'h-3 w-3' : 'h-4 w-4';

  return (
    <span
      aria-hidden="true"
      className={`relative z-10 flex flex-shrink-0 items-center justify-center rounded-full border-2 ${
        compact ? 'h-5 w-5' : 'h-7 w-7'
      } ${stateStyles[state]}`}
    >
      {state === 'done' && <CheckIcon className={iconSize} />}
      {state === 'waiting' && <ClockIcon className={iconSize} />}
      {state === 'problem' && <ExclamationTriangleIcon className={iconSize} />}
      {state === 'active' && (
        <span
          className={`rounded-full bg-white motion-safe:animate-pulse ${
            compact ? 'h-2 w-2' : 'h-2.5 w-2.5'
          }`}
        />
      )}
    </span>
  );
};

interface RequestProgressProps {
  request: ProgressRequest;
  media: ProgressMedia;
  title: MovieDetails | TvDetails;
  /** Small icons without labels, for cards */
  compact?: boolean;
}

const RequestProgress = ({
  request,
  media,
  title,
  compact = false,
}: RequestProgressProps) => {
  const intl = useIntl();
  const settings = useSettings();
  const [sawDownload, setSawDownload] = useState(false);

  const progress = getRequestProgress({ request, media, title, sawDownload });
  const { stage, steps, percent, releaseDate, releaseType, inCinemas } =
    progress;

  if (!sawDownload && (stage === 'downloading' || stage === 'importing')) {
    setSawDownload(true);
  }

  const mediaServerName =
    settings.currentSettings.mediaServerType === MediaServerType.EMBY
      ? 'Emby'
      : settings.currentSettings.mediaServerType === MediaServerType.PLEX
        ? 'Plex'
        : 'Jellyfin';

  const approvedLabel =
    stage === 'declined'
      ? messages.stepDeclined
      : steps.approved === 'done'
        ? messages.stepApproved
        : messages.stepApproval;

  const downloadLabel = progress.unreleased
    ? inCinemas
      ? messages.stepInCinemas
      : messages.stepNotReleased
    : steps.download === 'done'
      ? messages.stepDownloaded
      : stage === 'downloading'
        ? messages.stepDownloading
        : messages.stepDownload;

  const items = [
    {
      key: 'requested',
      state: steps.requested,
      label: intl.formatMessage(messages.stepRequested),
    },
    {
      key: 'approved',
      state: steps.approved,
      label: intl.formatMessage(approvedLabel),
    },
    {
      key: 'download',
      state: steps.download,
      label: intl.formatMessage(downloadLabel),
    },
    {
      key: 'available',
      state: steps.available,
      label: intl.formatMessage(messages.stepAvailable, { mediaServerName }),
    },
  ];

  const getSummary = () => {
    if (stage !== 'unreleased') {
      return intl.formatMessage(messages[stage], { mediaServerName, percent });
    }

    if (!releaseDate || !releaseType) {
      return intl.formatMessage(
        inCinemas ? messages.inCinemas : messages.unreleased
      );
    }

    const releaseMessages = {
      digital: inCinemas
        ? messages.inCinemasDigital
        : messages.unreleasedDigital,
      physical: inCinemas
        ? messages.inCinemasPhysical
        : messages.unreleasedPhysical,
      cinema: messages.unreleasedCinema,
      air: messages.unreleasedAir,
    };

    return intl.formatMessage(releaseMessages[releaseType], {
      date: intl.formatDate(releaseDate, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      }),
    });
  };

  const hasProblem = items.some((item) => item.state === 'problem');

  return (
    <div data-testid="request-progress">
      <ol className="flex" aria-label={intl.formatMessage(messages.progress)}>
        {items.map((item, index) => (
          <li
            key={item.key}
            className="relative flex min-w-0 flex-1 flex-col items-center"
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={`absolute right-1/2 h-0.5 w-full ${
                  compact ? 'top-[9px]' : 'top-[13px]'
                } ${item.state === 'upcoming' ? 'bg-gray-600' : 'bg-green-500'}`}
              />
            )}
            <StepIcon state={item.state} compact={compact} />
            <span
              className={
                compact
                  ? 'sr-only'
                  : `mt-1 text-center text-xs font-medium ${
                      item.state === 'upcoming' ? 'text-gray-400' : 'text-white'
                    }`
              }
            >
              {item.label}
              <span className="sr-only">
                {`: ${intl.formatMessage(stateMessages[item.state])}`}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {!compact && percent !== undefined && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-700">
          <div
            className={`h-full rounded-full transition-all duration-200 ease-in-out ${
              stage === 'downloadStalled' ? 'bg-yellow-500' : 'bg-green-500'
            }`}
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <p
        className={`${
          compact
            ? 'mt-1 whitespace-normal text-xs leading-tight'
            : 'mt-2 text-center text-sm'
        } ${hasProblem ? 'text-red-400' : 'text-gray-300'}`}
      >
        {getSummary()}
      </p>
    </div>
  );
};

export default RequestProgress;
