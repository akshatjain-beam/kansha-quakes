import { NextResponse, type NextRequest } from 'next/server';
import { webhookCallback } from 'grammy';
import { createBot, registerCommands } from '@kansha/telegram';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const baseUrl = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');

function getBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing');
  const bot = createBot({ token });
  registerCommands(bot, { db: getDb(), baseUrl });
  return bot;
}

const handler = async (req: NextRequest): Promise<Response> => {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (expected) {
    const got = req.headers.get('x-telegram-bot-api-secret-token');
    if (got !== expected) {
      return new NextResponse('forbidden', { status: 403 });
    }
  }
  const bot = getBot();
  const cb = webhookCallback(bot, 'std/http');
  return (await cb(req)) as Response;
};

export const POST = handler;
