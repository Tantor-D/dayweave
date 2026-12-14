import { z } from 'zod';
import { idSchema } from './id.ts';

export const projectNameLimit = 120;
export const projectLimit = 50;
const projectSchema = z.strictObject({
  id: idSchema,
  name: z.string().trim().min(1).max(projectNameLimit),
});
export type ActiveProject = z.infer<typeof projectSchema>;
export const activeProjectsSchema = z
  .array(projectSchema)
  .max(projectLimit)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    '主项目 ID 不能重复',
  );

export function reorderActiveProjects(items: ActiveProject[], fromId: string, toIndex: number) {
  const from = items.findIndex((item) => item.id === fromId);
  const to = Math.min(items.length - 1, Math.max(0, Math.trunc(toIndex)));
  if (from < 0 || from === to || Number.isNaN(to)) return items;
  const next = items.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function moveActiveProjectByOffset(items: ActiveProject[], id: string, delta: number) {
  return reorderActiveProjects(items, id, items.findIndex((item) => item.id === id) + delta);
}

export function pinActiveProjectToTop(items: ActiveProject[], id: string) {
  return reorderActiveProjects(items, id, 0);
}
