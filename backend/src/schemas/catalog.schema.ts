import { z } from 'zod';

const name = z.string().trim().min(1, 'Name is required').max(100, 'Name must have at most 100 characters');

export const projectKey = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        /^[A-Z][A-Z0-9-]{1,31}$/,
        'Key must have 2 to 32 characters (A-Z, 0-9, -) and start with a letter'
      )
  );

export const createClientSchema = z.object({ name });

export const updateClientSchema = z.object({
  name: name.optional(),
  archived: z.boolean().optional(),
  booked_in: z.enum(['VTT', 'TEMPO']).optional(),
});

export const createProjectSchema = z.object({
  key: projectKey,
  name,
  client_id: z.string().min(1, 'client_id is required'),
});

export const updateProjectSchema = z.object({
  key: projectKey.optional(),
  name: name.optional(),
  client_id: z.string().min(1).optional(),
  archived: z.boolean().optional(),
});

export type CreateClientInput = z.infer<typeof createClientSchema>;
export type UpdateClientInput = z.infer<typeof updateClientSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
