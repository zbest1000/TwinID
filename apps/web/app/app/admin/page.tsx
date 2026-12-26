'use client';

import * as React from 'react';
import { useAuth } from '../../../lib/auth-context';
import { adminApi, directoryApi } from '../../../lib/api';
import { Alert } from '../../../components/ui/alert';
import { PageHeader } from '../../../components/ui/page-header';
import { Tabs, TabPanel, type TabItem } from '../../../components/ui/tabs';
import { useResource } from './_components/shared';
import { OverviewTab } from './_components/overview-tab';
import { DirectoryTab } from './_components/directory-tab';
import { SourcesTab } from './_components/sources-tab';
import { JobsTab } from './_components/jobs-tab';
import { EscalationsTab } from './_components/escalations-tab';
import { BreakGlassTab } from './_components/break-glass-tab';
import { InfrastructureTab } from './_components/infrastructure-tab';

type TabKey = 'overview' | 'directory' | 'sources' | 'jobs' | 'escalations' | 'break-glass' | 'infrastructure';
const TAB_KEYS: TabKey[] = ['overview', 'directory', 'sources', 'jobs', 'escalations', 'break-glass', 'infrastructure'];
const SHODAN_KEY = 'twinid_admin_shodan_live';

function readHash(): TabKey {
  if (typeof window === 'undefined') return 'overview';
  const h = window.location.hash.replace('#', '') as TabKey;
  return TAB_KEYS.includes(h) ? h : 'overview';
}

export default function AdminPage() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Admin" />
        <Alert tone="warning" title="Admin only">
          This area is restricted to TwinID administrators. If you need access, ask an existing admin.
        </Alert>
      </div>
    );
  }
  return <AdminConsole />;
}

function AdminConsole() {
  const [tab, setTab] = React.useState<TabKey>('overview');
  const [visited, setVisited] = React.useState<Set<TabKey>>(() => new Set(['overview']));
  const [shodanLive, setShodanLive] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    const initial = readHash();
    setTab(initial);
    setVisited((v) => new Set(v).add(initial));
    try {
      const s = window.sessionStorage.getItem(SHODAN_KEY);
      if (s === 'true' || s === 'false') setShodanLive(s === 'true');
    } catch {
      /* storage unavailable */
    }
    const onHash = () => select(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function select(next: TabKey) {
    setTab(next);
    setVisited((v) => (v.has(next) ? v : new Set(v).add(next)));
    if (typeof window !== 'undefined' && window.location.hash !== `#${next}`) {
      window.history.replaceState(null, '', next === 'overview' ? window.location.pathname : `#${next}`);
    }
  }

  // Each section loads on its own the first time its tab opens; one failure never blanks the rest.
  const metrics = useResource(adminApi.metrics, visited.has('overview'), 'Metrics could not be loaded.');
  // Always loaded: its "needs attention" count is the badge that tells staff to look.
  const directory = useResource(directoryApi.summary, true, 'The broker directory could not be loaded.');
  const sources = useResource(adminApi.sources, visited.has('sources'), 'The source registry could not be loaded.');
  const jobs = useResource(adminApi.jobs, visited.has('jobs'), 'Jobs could not be loaded.');
  const escalations = useResource(adminApi.escalations, visited.has('escalations'), 'Escalations could not be loaded.');

  const items: Array<TabItem<TabKey>> = [
    { value: 'overview', label: 'Overview' },
    { value: 'directory', label: 'Broker directory', count: directory.data?.needsAttention || undefined },
    { value: 'sources', label: 'Source health' },
    { value: 'jobs', label: 'Jobs' },
    { value: 'escalations', label: 'Escalations', count: escalations.data?.length },
    { value: 'break-glass', label: 'Break-glass' },
    { value: 'infrastructure', label: 'Infrastructure' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Admin"
        description="Operations console: anonymised metrics, the broker directory, source health, recent jobs, escalations and audited emergency access."
      />
      <Tabs id="admin" label="Admin sections" items={items} value={tab} onChange={select} className="w-full sm:w-auto" />

      <TabPanel id="admin" value="overview" active={tab}>
        <OverviewTab metrics={metrics} />
      </TabPanel>
      <TabPanel id="admin" value="directory" active={tab}>
        {visited.has('directory') && <DirectoryTab summary={directory} />}
      </TabPanel>
      <TabPanel id="admin" value="sources" active={tab}>
        <SourcesTab sources={sources} />
      </TabPanel>
      <TabPanel id="admin" value="jobs" active={tab}>
        <JobsTab jobs={jobs} />
      </TabPanel>
      <TabPanel id="admin" value="escalations" active={tab}>
        <EscalationsTab escalations={escalations} />
      </TabPanel>
      <TabPanel id="admin" value="break-glass" active={tab}>
        <BreakGlassTab />
      </TabPanel>
      <TabPanel id="admin" value="infrastructure" active={tab}>
        <InfrastructureTab
          configured={shodanLive}
          onConfigured={(live) => {
            setShodanLive(live);
            try {
              if (live === null) window.sessionStorage.removeItem(SHODAN_KEY);
              else window.sessionStorage.setItem(SHODAN_KEY, String(live));
            } catch {
              /* storage unavailable */
            }
          }}
        />
      </TabPanel>
    </div>
  );
}
