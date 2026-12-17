import { defaultRestPeriods } from '../domain/rest-periods.ts';
import { defaultLiquidGlass } from '../domain/liquid-glass';
import { defaultNeumorphism } from '../domain/neumorphism';
import { api } from './api.ts';
import { defaultStatistics } from '../domain/statistics.ts';
import type { Preferences } from '../domain/types.ts';

// A dev server can serve the new client while its backend still returns pre-v0.4 preferences.
function normalizePreferences(value: Preferences): Preferences {
  return {
    ...value,
    activeProjects: value.activeProjects ?? [],
    activeProjectsCollapsed: value.activeProjectsCollapsed ?? false,
    liquidGlass: { ...defaultLiquidGlass, ...value.liquidGlass },
    showUntimed: value.showUntimed ?? false,
    neumorphism: { ...defaultNeumorphism, ...value.neumorphism },
    restPeriods: value.restPeriods ?? defaultRestPeriods(),
    autoCompleteParents: value.autoCompleteParents ?? true,
    statistics: value.statistics ?? structuredClone(defaultStatistics),
  };
}
export const readPreferences = () => api<Preferences>('/preferences').then(normalizePreferences);
export const savePreferences = (patch: Partial<Preferences>) =>
  api<Preferences>('/preferences', patch, 'PATCH').then(normalizePreferences);

export const initialPreferences: Preferences = {
  activeProjects: [],
  activeProjectsCollapsed: false,
  liquidGlass: { ...defaultLiquidGlass },
  neumorphism: { ...defaultNeumorphism },
  statistics: structuredClone(defaultStatistics),
  theme: 'neumorphism-light',
  days: 1,
  orientation: 'vertical',
  showUntimed: false,
  panelWidth: 352.734375,
  hiddenTags: [],
  hiddenTasks: [],
  hiddenStatuses: [],
  showArchived: false,
  restPeriods: defaultRestPeriods(),
  dayStart: 600,
  dayEnd: 1290,
  inheritParentTags: true,
  autoCompleteParents: false,
};

// Reapply only outstanding optimistic changes whenever the server baseline advances.
export function createPreferenceQueue(
  publish: (preferences: Preferences, loaded: boolean) => void,
  report: (error: Error) => void,
  read = readPreferences,
  save = savePreferences,
) {
  let baseline: Preferences | undefined;
  let loading: Promise<boolean> | undefined;
  let tail: Promise<boolean> | undefined;
  const pending: Partial<Preferences>[] = [];

  function render() {
    const current = { ...(baseline ?? initialPreferences) };
    for (const patch of pending) if (!patch.theme) Object.assign(current, patch);
    publish(current, !!baseline);
  }

  function load() {
    if (!loading) {
      loading = read().then(
        (value) => {
          baseline = value;
          render();
          return true;
        },
        (error) => {
          loading = undefined;
          report(error);
          return false;
        },
      );
    }
    return loading;
  }

  function update(patch: Partial<Preferences>) {
    if (!baseline && ('activeProjects' in patch || 'activeProjectsCollapsed' in patch))
      return Promise.resolve(false);
    const ready = load();
    const previous = tail ?? ready;
    pending.push(patch);
    render();
    tail = previous.then(async () => {
      try {
        if (!(await ready)) return false;
        baseline = await save(patch);
        return true;
      } catch (error) {
        report(error as Error);
        return false;
      } finally {
        pending.shift();
        render();
      }
    });
    return tail;
  }

  return { load, update };
}
