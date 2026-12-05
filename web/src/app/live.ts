import { useMemo, useSyncExternalStore } from 'react';

import { eventHub, type ConnectionStatus } from '../api/events';
import { initialLiveState, liveReducer, mergeTelemetry, type LiveState } from '../api/liveState';
import { useTelemetryHistory } from '../api/queries';
import type { ServerEvent, TelemetrySample } from '../api/types';

type EventListener = (event: ServerEvent, prev: LiveState, next: LiveState) => void;

/**
 * Holds everything pushed over SSE, outside React. Components read slices with
 * `useLive(selector)`, so a telemetry tick only re-renders what shows telemetry.
 * Selectors must return existing references (slices), never new objects.
 */
class LiveStore {
  private state: LiveState = initialLiveState;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<EventListener>();
  private unsubscribe: (() => void) | null = null;

  getState = (): LiveState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Called after each event is reduced, with the state before and after. */
  onEvent = (listener: EventListener): (() => void) => {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  };

  connect(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = eventHub.subscribe((event) => this.dispatch(event));
    eventHub.start();
  }

  /** Drops pushed state (after a reconnect, REST queries are refetched instead). */
  reset(): void {
    this.state = liveReducer(this.state, { type: 'reset' });
    this.notify();
  }

  private dispatch(event: ServerEvent): void {
    const prev = this.state;
    const next = liveReducer(prev, { type: 'event', event, now: Date.now() });
    this.state = next;
    this.notify();
    for (const listener of this.eventListeners) listener(event, prev, next);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

export const liveStore = new LiveStore();

export function useLive<T>(selector: (state: LiveState) => T): T {
  return useSyncExternalStore(liveStore.subscribe, () => selector(liveStore.getState()));
}

const subscribeStatus = (callback: () => void) => eventHub.onStatus(() => callback());
const getStatus = () => eventHub.status;

export function useConnectionStatus(): ConnectionStatus {
  return useSyncExternalStore(subscribeStatus, getStatus);
}

/** REST history (`GET /api/telemetry`) merged with samples pushed since. */
export function useTelemetry(): { samples: TelemetrySample[]; isLoading: boolean } {
  const history = useTelemetryHistory();
  const live = useLive((state) => state.telemetry);
  const samples = useMemo(() => mergeTelemetry(history.data ?? [], live), [history.data, live]);
  return { samples, isLoading: history.isLoading && live.length === 0 };
}

/** Latest sample, or undefined before the first reading. */
export function latestSample(samples: readonly TelemetrySample[]): TelemetrySample | undefined {
  return samples[samples.length - 1];
}
