import { z } from "zod";

export const AdminListQuerySchema = z.object({
  role: z.enum(["ALL", "ADMIN_FULL", "ADMIN_ADD_ONLY"]).optional(),
  status: z.enum(["ALL", "ACTIVE", "DISABLED"]).optional(),
});

export const AddAdminSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(200),
  name: z.string().trim().max(80).optional().nullable(),
  role: z.enum(["ADMIN_ADD_ONLY", "ADMIN_FULL"]).default("ADMIN_ADD_ONLY"),
  confirmEmail: z.string().trim().max(200).optional(),
});

export const UpdateAdminSchema = z.object({
  role: z.enum(["ADMIN_ADD_ONLY", "ADMIN_FULL"]),
  isActive: z.boolean(),
  expectedRole: z.enum(["ADMIN_ADD_ONLY", "ADMIN_FULL"]),
  expectedIsActive: z.boolean(),
  confirmEmail: z.string().trim().max(200).optional(),
});

export type AdminListQueryInput = z.infer<typeof AdminListQuerySchema>;
export type AddAdminInput = z.infer<typeof AddAdminSchema>;
export type UpdateAdminInput = z.infer<typeof UpdateAdminSchema>;
