import { z } from "zod";
import type { Pool } from "pg";
const statuses = ["QUEUED","PROCESSING","RETRY","ACCEPTED","FAILED","UNKNOWN"] as const;
const integer = (min: number, max: number, fallback: number) =>
  z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().min(min).max(max)).optional().transform(value => value ?? fallback);
export const projectHistoryQuery = z.object({
  limit: integer(1,100,25),
  offset: integer(0,10000,0),
  status: z.enum(statuses).optional()
}).strict();
export const consoleHistoryQuery = projectHistoryQuery.extend({ projectId: z.uuid().optional() });
type Filters = z.infer<typeof consoleHistoryQuery>;
type Scope = { projectId: string; accountId?: never } | { accountId: string; projectId?: never };

export async function listMessageHistory(pool: Pool, scope: Scope, filters: Filters) {
  if (!scope.accountId && !scope.projectId) throw new Error("Authenticated history scope required");
  const values = [scope.accountId ?? null, scope.projectId ?? null, filters.projectId ?? null,
    filters.status ?? null, filters.limit + 1, filters.offset];
  const result = await pool.query(`SELECT m.id,pr.id AS project_id,pr.slug AS project_slug,
      m.template,m.recipient_mask,m.status,m.attempts,m.created_at,m.updated_at
    FROM mail_messages m JOIN mail_projects pr ON pr.id=m.project_id
    WHERE ($1::uuid IS NULL OR pr.account_id=$1)
      AND ($2::uuid IS NULL OR m.project_id=$2)
      AND ($3::uuid IS NULL OR m.project_id=$3)
      AND ($4::text IS NULL OR m.status=$4)
    ORDER BY m.created_at DESC,m.id DESC LIMIT $5 OFFSET $6`, values);
  const hasMore = result.rows.length > filters.limit;
  return {messages:result.rows.slice(0, filters.limit),limit:filters.limit,offset:filters.offset,
    nextOffset:hasMore && filters.offset + filters.limit <= 10000 ? filters.offset + filters.limit : null,
    note:"ACCEPTED means provider acceptance, not confirmed inbox delivery"};
}
