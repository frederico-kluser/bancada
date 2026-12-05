import { MOCK } from '../lib/env';
import { SERVER_EVENT_TYPES, isServerEvent } from './liveState';
import type { ServerEvent } from './types';

export type ConnectionStatus = 'connecting' | 'open' | 'offline';
type EventListener = (event: ServerEvent) => void;
type StatusListener = (status: ConnectionStatus) => void;

const MAX_BACKOFF_MS = 15_000;

/**
 * Single shared Server-Sent Events connection to `/api/events`.
 * Reconnects with exponential backoff + jitter. Accepts both unnamed events
 * (`data: {...}`) and named ones (`event: <type>`), so the server may use either.
 */
class EventHub {
  status: ConnectionStatus = 'connecting';
  private source: EventSource | null = null;
  private listeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;
    if (MOCK) {
      void import('./mock/server').then((mock) => {
        mock.subscribeMockEvents((event) => this.emit(event));
        this.setStatus('open');
      });
      return;
    }
    this.open();
  }

  /** Drops the backoff and reconnects immediately (the "Retry now" button). */
  reconnectNow(): void {
    if (MOCK) return;
    clearTimeout(this.timer);
    this.source?.close();
    this.source = null;
    this.attempt = 0;
    this.open();
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private open(): void {
    if (this.attempt === 0) this.setStatus('connecting');
    let source: EventSource;
    try {
      source = new EventSource('/api/events');
    } catch {
      this.setStatus('offline');
      this.scheduleReconnect();
      return;
    }
    this.source = source;

    const handle = (message: MessageEvent<string>) => {
      let payload: unknown;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (isServerEvent(payload)) this.emit(payload);
    };

    source.onopen = () => {
      this.attempt = 0;
      this.setStatus('open');
    };
    source.onmessage = handle;
    for (const type of SERVER_EVENT_TYPES) source.addEventListener(type, handle as (e: Event) => void);
    source.onerror = () => {
      source.close();
      if (this.source === source) this.source = null;
      this.setStatus('offline');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    clearTimeout(this.timer);
    const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.attempt);
    const delay = base * (0.8 + Math.random() * 0.4);
    this.attempt += 1;
    this.timer = setTimeout(() => this.open(), delay);
  }

  private emit(event: ServerEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }
}

export const eventHub = new EventHub();
