import { Router } from 'express';
import { requireAuth, requireCsrf, requireRole } from '../security.js';
import { getSalesReport, saveReport } from '../services/reports.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

router.get('/report', (req, res) => {
  res.json({ report: getSalesReport(req.query.from, req.query.to) });
});

router.post('/report/save', requireCsrf, (req, res) => {
  const report = getSalesReport(req.body?.from, req.body?.to);
  const id = saveReport(report, req.auth.id);
  res.status(201).json({ id, report });
});

export default router;
