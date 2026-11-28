import { z } from 'zod';

export const catalogQuery = z.object({
  q: z.string().trim().max(200).default(''),
  category: z.string().max(100).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

export const installUrlBody = z.object({
  url: z.string().trim().max(4096).url().refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  }, 'Use a public HTTPS URL without credentials or a fragment'),
});

export const installCatalogBody = z.object({
  packageName: z.string().max(255).regex(/^[a-zA-Z][a-zA-Z0-9_.]*$/),
});

export const appTypeQuery = z.object({
  type: z.enum(['system', 'user', 'preinstalled', 'all']).default('all'),
});

export const packageNameParam = z.object({
  serial: z.string().regex(/^[a-zA-Z0-9.:_-]+$/),
  packageName: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.]*$/, 'Invalid package name'),
});

export const permissionBody = z.object({
  permission: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.]*$/, 'Invalid permission name'),
});
