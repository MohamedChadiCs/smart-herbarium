import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const offsetOf = (p: { page: number; pageSize: number }) => (p.page - 1) * p.pageSize;
export const pageMeta = (p: { page: number; pageSize: number }, total: number) => ({ page: p.page, pageSize: p.pageSize, total });
