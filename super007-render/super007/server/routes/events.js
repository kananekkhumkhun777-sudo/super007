import { Router } from 'express';
import { CUSTOMER_COOKIE, STAFF_COOKIE, isActiveSessionToken } from '../security.js';
import { subscribeEvents } from '../services/events.js';

const router = Router();

router.get('/', (req, res) => {
  if (!req.auth) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n');
  const send = (event) => {
    const message = { type: event.type, at: event.at };
    if (req.auth.type === 'staff') message.details = event.details;
    res.write('data: ' + JSON.stringify(message) + '\n\n');
  };
  const unsubscribe = subscribeEvents(send);
  const cookieName = req.auth.type === 'staff' ? STAFF_COOKIE : CUSTOMER_COOKIE;
  const userType = req.auth.type;
  const userId = req.auth.id;
  const heartbeat = setInterval(() => {
    if (!isActiveSessionToken(req.cookies?.[cookieName], userType, userId)) {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
      return;
    }
    res.write(': heartbeat\n\n');
  }, 25000);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

export default router;
