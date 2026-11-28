import { Router } from 'express';
import { validate } from '../middleware/validate';
import { catalogQuery } from '../validators/app.validator';
import { appCatalogService } from '../services/app-catalog.service';

const router = Router();
router.get('/', validate(catalogQuery, 'query'), async (req, res, next) => {
  try {
    const { q, category, page } = req.query;
    res.json({ data: await appCatalogService.search(q as string, category as string, Number(page)) });
  } catch (error) { next(error); }
});
export default router;
