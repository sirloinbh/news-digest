import { QueryClientProvider } from '@tanstack/react-query';
import { BookOpenIcon, BriefcaseIcon, NewspaperIcon } from 'lucide-react';
import { BrowserRouter, Route, Routes } from 'react-router';

import { AppShell, type NavItem } from './components/layout/app-shell';
import { Toaster } from './components/ui/sonner';
import { HomeIcon, LockedIcon } from './lib/icons';
import { createQueryClient } from './lib/query';
import { BriefingPage } from './pages/briefing/briefing-page';
import { DeepReadPage } from './pages/deep-read/deep-read-page';
import { FeedPage } from './pages/feed/feed-page';
import { JobsPage } from './pages/jobs/jobs-page';
import { SecurityPage } from './pages/security/security-page';
import { AccountActions, SignInGate } from './sign-in';

// Every page URL lives here (docs/directory-rules.md in the central repository).
const pages = {
  feed: '/',
  briefing: '/briefing',
  deepRead: '/deep-read',
  jobs: '/jobs',
  security: '/security',
} as const;

// Main menu (LNB) items, in display order.
const nav: NavItem[] = [
  { to: pages.feed, label: 'Feed', icon: HomeIcon },
  { to: pages.briefing, label: 'Briefing', icon: NewspaperIcon },
  { to: pages.deepRead, label: 'Deep read', icon: BookOpenIcon },
  { to: pages.jobs, label: 'Jobs', icon: BriefcaseIcon },
  { to: pages.security, label: 'Security', icon: LockedIcon },
];

const queryClient = createQueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SignInGate>
          <AppShell
            appName="News Digest"
            nav={nav}
            // Without the menu button the top bar fits a phone; the five pages are tabs at the bottom there (#128).
            navigation="adaptive"
            actions={<AccountActions />}
          >
            <Routes>
              <Route path={pages.feed} element={<FeedPage />} />
              <Route path={pages.briefing} element={<BriefingPage />} />
              <Route path={pages.deepRead} element={<DeepReadPage />} />
              <Route path={pages.jobs} element={<JobsPage />} />
              <Route path={pages.security} element={<SecurityPage />} />
            </Routes>
          </AppShell>
        </SignInGate>
        <Toaster />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
