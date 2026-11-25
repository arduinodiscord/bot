import { container } from '@sapphire/framework';
import type { MessageRecord, TicketRecord } from './types';

/**
 * A tiny typed event hub so other features (analytics, a dashboard push
 * channel, auto-tagging, ...) can react to modmail without the core knowing
 * about them. Handlers run after the action has been committed; a throwing
 * or rejecting handler is logged and never breaks modmail itself.
 */

export interface TicketOpenedEvent {
  ticket: TicketRecord;
  /** 'user' when the member DMed in; 'staff' for /contact. */
  origin: 'user' | 'staff';
}

export interface TicketMessageEvent {
  ticket: TicketRecord;
  message: MessageRecord;
}

export interface TicketClosedEvent {
  ticket: TicketRecord;
  /** True when closed by the scheduled-close sweep. */
  scheduled: boolean;
}

export interface ModmailEventMap {
  ticketOpened: TicketOpenedEvent;
  message: TicketMessageEvent;
  ticketClosed: TicketClosedEvent;
}

type Handler<T> = (event: T) => void | Promise<void>;

export class ModmailHooks {
  private readonly handlers: { [K in keyof ModmailEventMap]: Set<Handler<ModmailEventMap[K]>> } = {
    ticketOpened: new Set(),
    message: new Set(),
    ticketClosed: new Set(),
  };

  public constructor(
    private readonly onError: (event: string, error: unknown) => void = () => undefined
  ) {}

  /** Subscribe; returns an unsubscribe function. */
  public on<K extends keyof ModmailEventMap>(
    event: K,
    handler: Handler<ModmailEventMap[K]>
  ): () => void {
    this.handlers[event].add(handler);
    return () => this.handlers[event].delete(handler);
  }

  public onTicketOpened(handler: Handler<TicketOpenedEvent>) {
    return this.on('ticketOpened', handler);
  }

  public onMessage(handler: Handler<TicketMessageEvent>) {
    return this.on('message', handler);
  }

  public onTicketClosed(handler: Handler<TicketClosedEvent>) {
    return this.on('ticketClosed', handler);
  }

  /** Run every handler for `event`; resolves once all have settled. */
  public async emit<K extends keyof ModmailEventMap>(
    event: K,
    payload: ModmailEventMap[K]
  ): Promise<void> {
    await Promise.all(
      [...this.handlers[event]].map(async (handler) => {
        try {
          await handler(payload);
        } catch (error) {
          this.onError(event, error);
        }
      })
    );
  }
}

/** The process-wide hub the modmail service emits on. */
export const modmailHooks = new ModmailHooks((event, error) => {
  const log = container.logger?.error.bind(container.logger) ?? console.error;
  log(`Modmail: a ${event} hook failed:`, error);
});
