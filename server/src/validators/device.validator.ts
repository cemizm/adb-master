import { z } from 'zod';

export const serialParam = z.object({
  serial: z.string().regex(/^[a-zA-Z0-9.:_-]+$/, 'Invalid serial format'),
});

export const deviceNameBody = z.object({
  name: z.string().trim().max(80),
});
