import Badge from '@app/components/Common/Badge';
import RequestProgress from '@app/components/RequestProgress';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { MediaRequestStatus } from '@server/constants/media';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { useIntl } from 'react-intl';

const messages = defineMessages(
  'components.RequestProgress.TitleRequestProgress',
  {
    yourRequest: 'Your Request',
    request: 'Request Progress',
    season: 'Season {seasonNumber}',
  }
);

interface TitleRequestProgressProps {
  title: MovieDetails | TvDetails;
}

/** Progress of the unfinished requests for a title that the user may see */
const TitleRequestProgress = ({ title }: TitleRequestProgressProps) => {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const media = title.mediaInfo;
  const canViewAll = hasPermission(
    [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
    { type: 'or' }
  );

  const allRequests = media?.requests ?? [];
  const requests = allRequests.filter((request) => {
    const isOwn = request.requestedBy?.id === user?.id;

    // The status badge already covers finished requests
    if (request.status === MediaRequestStatus.COMPLETED) {
      return false;
    }

    // A declined request only matters to its owner, until there is a newer one
    if (request.status === MediaRequestStatus.DECLINED) {
      return (
        isOwn &&
        !allRequests.some(
          (other) => other.is4k === request.is4k && other.id > request.id
        )
      );
    }

    return canViewAll || isOwn;
  });

  if (!media || !requests.length) {
    return null;
  }

  return (
    <div className="mb-6 space-y-4">
      {requests.map((request) => (
        <div
          key={`request-progress-${request.id}`}
          className="rounded-lg bg-gray-800 p-4 shadow ring-1 ring-gray-700"
        >
          <div className="mb-3 flex flex-wrap items-center gap-2 font-bold text-white">
            <span>
              {intl.formatMessage(
                request.requestedBy?.id === user?.id
                  ? messages.yourRequest
                  : messages.request
              )}
            </span>
            {request.is4k && <Badge badgeType="warning">4K</Badge>}
            {(request.seasons ?? []).map((season) => (
              <Badge key={`request-progress-season-${season.id}`}>
                {season.seasonNumber === 0
                  ? intl.formatMessage(globalMessages.specials)
                  : intl.formatMessage(messages.season, {
                      seasonNumber: season.seasonNumber,
                    })}
              </Badge>
            ))}
          </div>
          <RequestProgress request={request} media={media} title={title} />
        </div>
      ))}
    </div>
  );
};

export default TitleRequestProgress;
