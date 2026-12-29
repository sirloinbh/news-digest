import { BellIcon, BellOffIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '../../components/ui/button';
import { toast } from '../../components/ui/sonner';
import { SendIcon } from '../../lib/icons';
import {
  disablePush,
  enablePush,
  pushConfig,
  pushSubscribed,
  pushSupported,
  sendTestPush,
} from '../../lib/web-push';

// The Subscribe control (#42): a block on the feed that subscribes this browser to Web Push for high job
// matches and critical findings. It is hidden where the browser cannot do push (iOS needs the app on the home
// screen first) or the server has no VAPID keys yet, so it never shows a button that cannot work.
type State = { status: 'hidden' } | { status: 'ready'; publicKey: string; subscribed: boolean };

const devices = (count: number) => `${count} ${count === 1 ? 'device' : 'devices'}`;

export function PushControl() {
  const [state, setState] = useState<State>({ status: 'hidden' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported()) return;
    let active = true;
    void (async () => {
      try {
        const config = await pushConfig();
        if (!config.enabled || !config.publicKey) return;
        const subscribed = await pushSubscribed();
        if (active) setState({ status: 'ready', publicKey: config.publicKey, subscribed });
      } catch {
        // Not reachable or not signed in: stay hidden.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (state.status === 'hidden') return null;
  const { publicKey, subscribed } = state;

  const toggle = async () => {
    setBusy(true);
    try {
      if (subscribed) {
        await disablePush();
        setState({ status: 'ready', publicKey, subscribed: false });
        toast.success('Notifications are off on this device');
      } else if (await enablePush(publicKey)) {
        setState({ status: 'ready', publicKey, subscribed: true });
        toast.success('Notifications are on for this device');
      } else {
        toast.error('Notifications are blocked. Allow them in the browser settings first.');
      }
    } catch {
      toast.error('Could not change the notification setting. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    try {
      const { sent, removed, failed } = await sendTestPush();
      const missed = removed + failed;
      if (sent === 0)
        toast.error(
          'The test notification could not be delivered. Turn notifications off and on again.',
        );
      else if (missed > 0)
        toast.error(
          `Sent to ${devices(sent)}, but ${devices(missed)} could not be reached. If this one got nothing, turn notifications off and on again.`,
        );
      else toast.success('A test notification was sent');
    } catch {
      toast.error('Could not send the test notification.');
    } finally {
      setBusy(false);
    }
  };

  const Icon = subscribed ? BellOffIcon : BellIcon;
  return (
    <section aria-labelledby="push-title" className="flex flex-col gap-2">
      <h2 id="push-title">Push notifications</h2>
      <p className="text-caption text-muted-foreground">
        {subscribed ? 'On' : 'Off'} for this device. They tell you about the morning briefing, jobs
        that match you well and critical security findings.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => void toggle()}>
          <Icon aria-hidden />
          {subscribed ? 'Turn notifications off' : 'Turn notifications on'}
        </Button>
        {subscribed && (
          <Button variant="outline" disabled={busy} onClick={() => void sendTest()}>
            <SendIcon aria-hidden />
            Send a test notification
          </Button>
        )}
      </div>
    </section>
  );
}
