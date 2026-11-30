import 'dotenv/config';
import { installCentralDashboard } from './server/centralDashboard.ts';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type {
  Appointment,
  ConflictSnapshot,
  CustomFieldDefinition,
  HospitalSite,
  InvitationCode,
  Patient,
  StaffRole,
} from './src/types.ts';
import {
  applyCloudSyncItem,
  checkCloudDbHealth,
  closeCloudPostgres,
  confirmPasswordResetInCloud,
  createInvitationInCloud,
  deleteCustomFieldInCloud,
  getCloudCounts,
  initCloudPostgres,
  redeemInvitationAndCreateStaffInCloud,
  registerHospitalInCloud,
  resetCloudDatabaseInPg,
  resolveCloudConflictForPatient,
  savePasswordResetInCloud,
  simulateCloudConflictOnPatient,
  updateStaffInCloud,
  upsertAppointmentInCloud,
  upsertCustomFieldInCloud,
} from './server/cloudPostgresStore.ts';
import type { StoredQueueItem, StoredStaff } from './server/localSqliteStore.ts';
import { createSeedDatabases } from './server/seedData.ts';

const CLOUD_PORT = Number(process.env.CLOUD_PORT || process.env.PORT) || 4000;
const CLOUD_SYNC_SECRET = (process.env.CLOUD_SYNC_SECRET || '').trim();
const LEGACY_CLOUD_JSON_PATH = path.resolve(process.cwd(), '.data', 'cloud-central.json');

function timingSafeSecretMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function extractCloudSecret(req: Request): string {
  const headerSecret = req.headers['x-cloud-sync-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim()) {
    return headerSecret.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function requireCloudAuth(req: Request, res: Response, next: NextFunction): void {
  const provided = extractCloudSecret(req);
  if (!timingSafeSecretMatch(provided, CLOUD_SYNC_SECRET)) {
    res.status(401).json({ error: 'Unauthorized cloud sync request.' });
    return;
  }
  next();
}

async function startCloudServer(): Promise<void> {
  if (!CLOUD_SYNC_SECRET) {
    throw new Error('CLOUD_SYNC_SECRET environment variable is required to start the Cloud Express service.');
  }

  await initCloudPostgres({
    legacyCloudJsonPath: LEGACY_CLOUD_JSON_PATH,
    createSeedCloud: () => createSeedDatabases().cloud,
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  installCentralDashboard(app);

  app.get('/health', async (_req, res) => {
    try {
      await checkCloudDbHealth();
      res.json({
        ok: true,
        service: 'edgesync-cloud',
        database: 'neon-postgresql',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        service: 'edgesync-cloud',
        error: err instanceof Error ? err.message : 'Database health check failed.',
      });
    }
  });

  app.get('/api/cloud/health', requireCloudAuth, async (_req, res) => {
    try {
      await checkCloudDbHealth();
      res.json({
        ok: true,
        service: 'edgesync-cloud',
        database: 'neon-postgresql',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        service: 'edgesync-cloud',
        error: err instanceof Error ? err.message : 'Cloud PostgreSQL unreachable.',
      });
    }
  });

  app.post('/api/cloud/sync', requireCloudAuth, async (req, res) => {
    const items = Array.isArray(req.body?.items) ? (req.body.items as StoredQueueItem[]) : [];
    const results = [];
    for (const item of items) {
      const outcome = await applyCloudSyncItem(item);
      results.push(outcome);
    }
    res.json({ results });
  });

  app.post('/api/cloud/replay', requireCloudAuth, async (req, res) => {
    const item = req.body?.item as StoredQueueItem | undefined;
    if (!item || !item.operationId) {
      res.status(400).json({ error: 'Missing queued operation payload.' });
      return;
    }

    const before = await getCloudCounts();
    const outcome = await applyCloudSyncItem(item);
    const after = await getCloudCounts();

    res.json({
      operationId: item.operationId,
      status: outcome.status === 'deduplicated' ? 'deduplicated' : 'applied',
      patientCountBefore: before.patientCount,
      patientCountAfter: after.patientCount,
      visitCountBefore: before.visitCount,
      visitCountAfter: after.visitCount,
    });
  });

  app.post('/api/cloud/demo/simulate-conflict', requireCloudAuth, async (req, res) => {
    const patientId = String(req.body?.patientId ?? '').trim();
    if (!patientId) {
      res.status(400).json({ error: 'patientId is required.' });
      return;
    }
    const updated = await simulateCloudConflictOnPatient(patientId);
    res.json({ ok: true, updated });
  });

  app.post('/api/cloud/conflicts/resolve', requireCloudAuth, async (req, res) => {
    const patientId = String(req.body?.patientId ?? '').trim();
    const operationId = String(req.body?.operationId ?? '').trim();
    const resolution = String(req.body?.resolution ?? '') as 'keep_local' | 'keep_cloud' | 'merge';
    const localPatient = req.body?.localPatient as Patient | undefined;
    const mergedFields = req.body?.mergedFields as Partial<ConflictSnapshot> | undefined;
    const actorName = String(req.body?.actorName ?? 'Doctor').trim();

    if (!patientId || !operationId || !localPatient || !['keep_local', 'keep_cloud', 'merge'].includes(resolution)) {
      res.status(400).json({ error: 'Invalid conflict resolution payload.' });
      return;
    }

    const resolved = await resolveCloudConflictForPatient({
      patientId,
      operationId,
      resolution,
      localPatient,
      mergedFields,
      actorName,
    });

    if (!resolved) {
      res.status(404).json({ error: 'Patient record missing in cloud database.' });
      return;
    }

    res.json({ patient: resolved });
  });

  app.post('/api/cloud/hospitals/register', requireCloudAuth, async (req, res) => {
    const hospital = req.body?.hospital as HospitalSite | undefined;
    const adminStaff = req.body?.adminStaff as StoredStaff | undefined;
    const invitations = Array.isArray(req.body?.invitations)
      ? (req.body.invitations as InvitationCode[])
      : [];

    if (!hospital || !adminStaff) {
      res.status(400).json({ error: 'Invalid hospital registration payload.' });
      return;
    }

    const result = await registerHospitalInCloud({ hospital, adminStaff, invitations });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ ok: true });
  });

  app.post('/api/cloud/invitations', requireCloudAuth, async (req, res) => {
    const invite = req.body?.invitation as InvitationCode | undefined;
    if (!invite || !invite.code) {
      res.status(400).json({ error: 'Invalid invitation payload.' });
      return;
    }
    await createInvitationInCloud(invite);
    res.status(201).json({ ok: true });
  });

  app.post('/api/cloud/staff/signup', requireCloudAuth, async (req, res) => {
    const invitationCode = String(req.body?.invitationCode ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const staff = req.body?.staff as StoredStaff | undefined;

    if (!invitationCode || !email || !staff) {
      res.status(400).json({ error: 'Invalid staff signup payload.' });
      return;
    }

    const result = await redeemInvitationAndCreateStaffInCloud({
      invitationCode,
      email,
      staff,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ invitation: result.invitation });
  });

  app.patch('/api/cloud/staff/:userId', requireCloudAuth, async (req, res) => {
    const userId = String(req.params.userId);
    await updateStaffInCloud({
      userId,
      approvalStatus: req.body?.approvalStatus,
      active: typeof req.body?.active === 'boolean' ? req.body.active : undefined,
      role: req.body?.role as StaffRole | undefined,
      roles: Array.isArray(req.body?.roles) ? (req.body.roles as StaffRole[]) : undefined,
    });
    res.json({ ok: true });
  });

  app.post('/api/cloud/password-reset/request', requireCloudAuth, async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const code = String(req.body?.code ?? '').trim();
    const expiresAt = String(req.body?.expiresAt ?? '').trim();
    if (!email || !code || !expiresAt) {
      res.status(400).json({ error: 'Invalid password reset payload.' });
      return;
    }
    await savePasswordResetInCloud({ email, code, expiresAt });
    res.json({ ok: true });
  });

  app.post('/api/cloud/password-reset/confirm', requireCloudAuth, async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const resetCode = String(req.body?.resetCode ?? '').trim();
    const newPasswordHash = String(req.body?.newPasswordHash ?? '').trim();
    if (!email || !resetCode || !newPasswordHash) {
      res.status(400).json({ error: 'Invalid password reset confirmation payload.' });
      return;
    }
    const result = await confirmPasswordResetInCloud({ email, resetCode, newPasswordHash });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/cloud/custom-fields', requireCloudAuth, async (req, res) => {
    const field = req.body?.customField as CustomFieldDefinition | undefined;
    if (!field || !field.id) {
      res.status(400).json({ error: 'Invalid custom field payload.' });
      return;
    }
    await upsertCustomFieldInCloud(field);
    res.status(201).json({ ok: true });
  });

  app.delete('/api/cloud/custom-fields/:fieldId', requireCloudAuth, async (req, res) => {
    await deleteCustomFieldInCloud(String(req.params.fieldId));
    res.json({ ok: true });
  });

  app.post('/api/cloud/appointments', requireCloudAuth, async (req, res) => {
    const appointment = req.body?.appointment as Appointment | undefined;
    if (!appointment || !appointment.id) {
      res.status(400).json({ error: 'Invalid appointment payload.' });
      return;
    }
    await upsertAppointmentInCloud(appointment);
    res.json({ ok: true });
  });

  app.post('/api/cloud/reset', requireCloudAuth, async (_req, res) => {
    await resetCloudDatabaseInPg(createSeedDatabases().cloud);
    res.json({ ok: true });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Cloud Express unhandled error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Internal cloud server error.',
    });
  });

  const server = app.listen(CLOUD_PORT, '0.0.0.0', () => {
    console.log(`EdgeSync India Cloud Service running at http://0.0.0.0:${CLOUD_PORT} (Neon PostgreSQL)`);
  });

  const shutdown = async () => {
    server.close();
    await closeCloudPostgres();
    process.exit(0);
  };
  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
}

startCloudServer().catch((err) => {
  console.error('Failed to start EdgeSync Cloud Service:', err);
  process.exit(1);
});
