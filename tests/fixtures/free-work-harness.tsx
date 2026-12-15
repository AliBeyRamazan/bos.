import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FreeWorkPanel } from '@/app/components/free-work';
import {
  DEFAULT_ACADEMY_SETTINGS,
  applyAcademySettings,
  type Grading,
} from '@backend/services/academySettings';

export function applyGradingScale(patch: Partial<Grading>) {
  applyAcademySettings({
    ...DEFAULT_ACADEMY_SETTINGS,
    grading: { ...DEFAULT_ACADEMY_SETTINGS.grading, ...patch },
  });
}

export function resetAcademySettings() {
  applyAcademySettings(DEFAULT_ACADEMY_SETTINGS);
}

let mounted: { root: Root; host: HTMLDivElement } | null = null;

export function unmountFreeWorkHarness() {
  if (!mounted) return;
  mounted.root.unmount();
  mounted.host.remove();
  mounted = null;
}

export function mountFreeWorkHarness() {
  unmountFreeWorkHarness();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(<FreeWorkPanel />);
  mounted = { root, host };
}
