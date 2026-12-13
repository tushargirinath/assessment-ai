import { z } from "zod";

export const AuditListQuerySchema = z.object({
  adminId: z.string().trim().min(1).max(120).optional(),
  action: z.string().trim().min(1).max(80).optional(),
  entityType: z.string().trim().min(1).max(60).optional(),
  entityId: z.string().trim().min(1).max(120).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  cursorCreatedAt: z.string().trim().optional(),
  cursorId: z.string().trim().min(1).max(120).optional(),
});

export type AuditListQueryInput = z.infer<typeof AuditListQuerySchema>;
