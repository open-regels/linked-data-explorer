// packages/backend/src/routes/triplydb.readTarget.routes.ts
// GET /v1/triplydb/read-target, mounted on its own in registry.ts so the root
// page lists it (LDE #444).

import { Router, Request, Response, NextFunction } from 'express';
import * as triplydbService from '../services/triplydb.service';
import { sendProblem } from '../utils/problem';
import packageJson from '../../package.json';

const router = Router();

/**
 * Reading needs the server's TriplyDB account (LDE #335), not a token.
 * Without it, or with a refused base URL, this route answers 503.
 */
export function requireReadTarget(req: Request, res: Response, next: NextFunction): void {
  if (triplydbService.readTarget()) {
    next();
    return;
  }
  sendProblem(res, req, {
    status: 503,
    title: 'TriplyDB not configured',
    detail: 'No TriplyDB is configured on this backend',
  });
}

/**
 * GET /v1/triplydb/read-target
 * Where the explorers and editors read from: base URL, account and the SPARQL
 * endpoint of each fixed dataset. Public, and never the token.
 */
router.get('/', requireReadTarget, (_req: Request, res: Response) => {
  res.set('API-Version', packageJson.version);
  res.status(200).json(triplydbService.readTarget());
});

export default router;
