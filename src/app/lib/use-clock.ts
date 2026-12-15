import { useEffect, useState } from 'react';

// The current time, refreshed every `step` milliseconds and when the tab comes back into view, for
// screens that follow the clock (the pair on now, the minutes left of it).
export function useClock(step = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, step);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [step]);
  return now;
}
