import { type FormEvent, useRef, useState } from 'react';

import { BusyButton } from '../../components/busy-button/busy-button';
import { ExternalLink } from '../../components/external-link/external-link';
import { List } from '../../components/list/list';
import { QueryResult } from '../../components/query-result/query-result';
import { RecordRow } from '../../components/record-row/record-row';
import { SourceText } from '../../components/source-text/source-text';
import { toastSaved } from '../../components/toasts/toasts';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { ConfirmDialog } from '../../components/ui/confirm-dialog';
import { EmptyState } from '../../components/ui/empty-state';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Notice } from '../../components/ui/notice';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { apiKey, useApiMutation, useApiQuery } from '../../lib/query';
import { useNotice } from '../../lib/use-notice';

export type JobFilters = {
  keywords: string[];
  region: string | null;
  experienceYears: number | null;
};
export type JobPosting = {
  id: number;
  source: string;
  url: string;
  title: string;
  company: string;
  location: string | null;
  experience: string | null;
  deadline: string | null;
  firstSeenAt: string;
  closedAt: string | null;
  isNew: boolean;
  tags: string[];
  /** 0 to 100 against my skills, or null before the first match run. */
  matchScore: number | null;
  matchSkills: string[];
  /** The id of the application in dev-career-portfolio this posting was saved as, or null. */
  savedApplicationId: number | null;
};

const FILTERS_PATH = '/api/job-filters';
const POSTINGS_PATH = '/api/job-postings';

function FilterForm({ filters }: { filters: JobFilters }) {
  const { notice, status, error, clear } = useNotice();
  const [keywords, setKeywords] = useState(filters.keywords.join(', '));
  const [region, setRegion] = useState(filters.region ?? '');
  const [years, setYears] = useState(
    filters.experienceYears === null ? '' : String(filters.experienceYears),
  );
  const save = useApiMutation<JobFilters, JobFilters>(
    (body) => ({ path: FILTERS_PATH, method: 'PUT', body }),
    {
      invalidate: [apiKey(FILTERS_PATH), apiKey(POSTINGS_PATH)],
      onSuccess: () =>
        status('Filters saved. The list uses them now; new keywords are searched once a day.'),
      onError: error,
    },
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    clear();
    const parsedYears = years.trim() === '' ? null : Number(years);
    if (
      parsedYears !== null &&
      (!Number.isInteger(parsedYears) || parsedYears < 0 || parsedYears > 40)
    ) {
      error('Years of experience must be a whole number from 0 to 40');
      return;
    }
    save.mutate({
      keywords: keywords
        .split(',')
        .map((word) => word.trim())
        .filter(Boolean),
      region: region.trim() === '' ? null : region.trim(),
      experienceYears: parsedYears,
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Job filters">
      <div className="flex flex-col gap-1">
        <Label htmlFor="job-keywords">Keywords (up to 5, separated by commas)</Label>
        <Input
          id="job-keywords"
          value={keywords}
          onChange={(event) => setKeywords(event.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="job-region">Region contains</Label>
          <Input
            id="job-region"
            value={region}
            onChange={(event) => setRegion(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="job-years">My years of experience</Label>
          <Input
            id="job-years"
            inputMode="numeric"
            value={years}
            onChange={(event) => setYears(event.target.value)}
          />
        </div>
      </div>
      <p className="text-caption text-muted-foreground">
        The filters hide postings and do not close them. Hacker News posts are always shown.
      </p>
      <div className="flex items-center gap-3">
        <BusyButton type="submit" busy={save.isPending} busyLabel="Saving">
          Save filters
        </BusyButton>
      </div>
      <Notice notice={notice} />
    </form>
  );
}

const HIGH_MATCH = 70;

function Postings({ state, sort }: { state: 'open' | 'closed'; sort: 'new' | 'match' }) {
  // The row whose posting is being saved: focus goes back to it, because its Save button is gone after a save.
  const savingRow = useRef<HTMLElement | null>(null);
  const [saving, setSaving] = useState<JobPosting | null>(null);
  const save = useApiMutation<{ applicationId: number; duplicate: boolean }, number>(
    (id) => ({ path: `${POSTINGS_PATH}/${id}/save` }),
    {
      // Every state and order: the other lists also hold this posting.
      invalidate: [apiKey(POSTINGS_PATH)],
      onSuccess: (data) =>
        toastSaved(
          data.duplicate
            ? 'This posting was already in your applications.'
            : 'Saved as a draft in your applications.',
        ),
    },
  );
  const postings = useApiQuery<{ postings: JobPosting[] }>(
    apiKey(POSTINGS_PATH, state, sort),
    `${POSTINGS_PATH}?state=${state}&sort=${sort}`,
  );
  return (
    <>
      <ConfirmDialog
        open={saving !== null}
        onOpenChange={(open) => {
          if (!open) setSaving(null);
        }}
        title="Save to your applications?"
        description={
          saving ? (
            <>
              {`${saving.company} · ${saving.title}${saving.deadline ? ` · Deadline ${saving.deadline}` : ''}. A draft with its link and deadline is added in Dev Career Portfolio.`}
              {/* The dialog stays open after a failed save and covers the page, so the reason is shown here. */}
              <span role="alert" className="block text-destructive">
                {save.isError ? `Not saved: ${save.error.message}` : null}
              </span>
            </>
          ) : undefined
        }
        confirmLabel="Save"
        destructive={false}
        onConfirm={() => (saving ? save.mutateAsync(saving.id) : undefined)}
        returnFocusRef={savingRow}
      />
      <QueryResult query={postings} label="Loading postings">
        {(data) =>
          data.postings.length === 0 ? (
            <EmptyState
              title={state === 'open' ? 'No open postings yet' : 'No closed postings'}
              description={
                state === 'open'
                  ? 'Set keywords above. Postings are collected once a day.'
                  : undefined
              }
            />
          ) : (
            <List aria-label={state === 'open' ? 'Open postings' : 'Closed postings'}>
              {data.postings.map((posting) => (
                <RecordRow
                  key={posting.id}
                  tabIndex={-1}
                  aside={
                    <>
                      {posting.matchScore !== null && !posting.closedAt && (
                        <Badge variant={posting.matchScore >= HIGH_MATCH ? 'success' : 'outline'}>
                          Match {posting.matchScore}
                        </Badge>
                      )}
                      {posting.closedAt ? (
                        <Badge variant="secondary">Closed</Badge>
                      ) : posting.isNew ? (
                        <Badge variant="success">New</Badge>
                      ) : null}
                      {posting.savedApplicationId !== null ? (
                        <Badge variant="secondary">Saved</Badge>
                      ) : (
                        !posting.closedAt && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={(event) => {
                              savingRow.current = event.currentTarget.closest('li');
                              save.reset();
                              setSaving(posting);
                            }}
                          >
                            Save to applications
                          </Button>
                        )
                      )}
                    </>
                  }
                >
                  <ExternalLink href={posting.url}>
                    <SourceText text={posting.title} />
                  </ExternalLink>
                  <p className="text-caption text-muted-foreground">
                    {[posting.company, posting.location, posting.experience]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {posting.source}
                    {posting.deadline ? ` · Deadline ${posting.deadline}` : ' · No fixed deadline'}
                  </p>
                  {posting.matchSkills.length > 0 && !posting.closedAt && (
                    <p className="text-caption text-muted-foreground">
                      Matches your skills: {posting.matchSkills.join(', ')}
                    </p>
                  )}
                  {posting.tags.length > 0 && (
                    <ul aria-label="Stack" className="flex flex-wrap gap-1">
                      {posting.tags.map((tag) => (
                        <li key={tag}>
                          <Badge variant="outline">{tag}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </RecordRow>
              ))}
            </List>
          )
        }
      </QueryResult>
    </>
  );
}

export function JobsPage() {
  const filters = useApiQuery<JobFilters>(apiKey(FILTERS_PATH), FILTERS_PATH);
  const [state, setState] = useState<'open' | 'closed'>('open');
  const [sort, setSort] = useState<'new' | 'match'>('new');
  return (
    <section aria-labelledby="jobs-title" className="flex flex-col gap-4">
      <h1 id="jobs-title">Jobs</h1>
      <p className="text-body text-muted-foreground">
        New developer postings from Saramin and Work24 (searched with your keywords) and remote or
        Korea posts from the monthly Hacker News hiring thread. Postings that are no longer listed
        or whose deadline has passed are marked closed.
      </p>
      <QueryResult query={filters} label="Loading filters" shape="card">
        {(data) => <FilterForm filters={data} />}
      </QueryResult>
      <SegmentedControl
        label="Postings"
        value={state}
        onValueChange={setState}
        options={[
          { value: 'open', label: 'Open' },
          { value: 'closed', label: 'Closed' },
        ]}
      />
      <SegmentedControl
        label="Order"
        value={sort}
        onValueChange={setSort}
        options={[
          { value: 'new', label: 'Newest' },
          { value: 'match', label: 'Best match' },
        ]}
      />
      <Postings state={state} sort={sort} />
      <p className="text-caption text-muted-foreground">
        Powered by Saramin and Work24; Hacker News comments are shown as their first line. Each
        posting links to its source.
      </p>
    </section>
  );
}
