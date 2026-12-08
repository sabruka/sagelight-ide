import { useEffect, useState } from 'react';
import { sagelight } from '../../api';

/** Used when settings fail to load, so Intake still opens; matches the stored default. */
const FALLBACK_THRESHOLD = 50;

/**
 * Settings → Slack's confidence threshold, read when Intake opens. Null until it loads. Intake remounts when the owner
 * comes back from Settings, so a change applies then, without a refresh.
 */
export function useSlackThreshold(): number | null {
  const [threshold, setThreshold] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    sagelight.settings.get().then(
      (settings) => live && setThreshold(settings.slackCertaintyThreshold),
      () => live && setThreshold(FALLBACK_THRESHOLD),
    );
    return () => {
      live = false;
    };
  }, []);
  return threshold;
}
