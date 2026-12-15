import { EventEmitter } from 'node:events';

const bus = new EventEmitter();
bus.setMaxListeners(200);

export function publishEvent(type, details = {}) {
  bus.emit('update', { type, details, at: new Date().toISOString() });
}

export function subscribeEvents(listener) {
  bus.on('update', listener);
  return () => bus.off('update', listener);
}
