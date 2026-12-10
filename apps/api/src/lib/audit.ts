import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { logger } from '../logger';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  projectId?: string | null;
  orgId?: string | null;
  metadata?: Prisma.InputJsonValue;
  userId?: string | null;
}

/** Records an audit event. Failures are logged but never break the request. */
export async function audit(req: Request | null, e: AuditEntry, tx: Prisma.TransactionClient = prisma) {
  try {
    await tx.auditLog.create({
      data: {
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        projectId: e.projectId ?? null,
        orgId: e.orgId ?? null,
        metadata: e.metadata ?? {},
        userId: e.userId !== undefined ? e.userId : (req?.user?.id ?? null),
        ip: req?.ip ?? null,
      },
    });
  } catch (err) {
    logger.error({ err, action: e.action }, 'audit log write failed');
  }
}
