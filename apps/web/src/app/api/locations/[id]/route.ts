import { NextResponse, type NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PatchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  radiusKm: z.number().int().min(10).max(2000).optional(),
  minAlertMag: z.number().min(0).max(10).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const updates: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  if (parsed.data.name !== undefined) {
    updates.push(`name = $${i++}`);
    values.push(parsed.data.name);
  }
  if (parsed.data.radiusKm !== undefined) {
    updates.push(`radius_km = $${i++}`);
    values.push(parsed.data.radiusKm);
  }
  if (parsed.data.minAlertMag !== undefined) {
    updates.push(`min_alert_mag = $${i++}`);
    values.push(parsed.data.minAlertMag);
  }
  if (updates.length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  const db = getDb();
  await db.execute(
    sql.raw(`UPDATE locations SET ${updates.join(', ')} WHERE id = '${id}'`),
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const db = getDb();
  await db.execute(sql`DELETE FROM locations WHERE id = ${id}::uuid`);
  return NextResponse.json({ ok: true });
}
