import { Bot, GrammyError, HttpError } from 'grammy';

export interface BotConfig {
  token: string;
  webhookSecret?: string;
}

export function createBot(cfg: BotConfig): Bot {
  if (!cfg.token) {
    throw new Error('TELEGRAM_BOT_TOKEN is required');
  }
  const bot = new Bot(cfg.token);

  bot.catch((err) => {
    const ctx = err.ctx;
    const e = err.error;
    if (e instanceof GrammyError) {
      console.error(
        `[bot] grammy error in update ${ctx.update.update_id}:`,
        e.description,
      );
    } else if (e instanceof HttpError) {
      console.error(`[bot] http error in update ${ctx.update.update_id}:`, e.message);
    } else {
      console.error(`[bot] unknown error in update ${ctx.update.update_id}:`, e);
    }
  });

  return bot;
}

/** Send with light retry on 429. Caller is responsible for batch rate-limiting. */
export async function sendWithRetry(
  bot: Bot,
  chatId: number,
  text: string,
  opts: { parseMode?: 'MarkdownV2'; disableWebPreview?: boolean } = {},
): Promise<{ ok: true } | { ok: false; reason: 'blocked' | 'invalid' | 'rate_limited' | 'other'; error: unknown }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await bot.api.sendMessage(chatId, text, {
        parse_mode: opts.parseMode ?? 'MarkdownV2',
        link_preview_options: { is_disabled: opts.disableWebPreview ?? true },
      });
      return { ok: true };
    } catch (err) {
      if (err instanceof GrammyError) {
        if (err.error_code === 403) {
          return { ok: false, reason: 'blocked', error: err };
        }
        if (err.error_code === 400) {
          return { ok: false, reason: 'invalid', error: err };
        }
        if (err.error_code === 429) {
          const retryAfter = err.parameters?.retry_after ?? 1;
          await new Promise((r) => setTimeout(r, (retryAfter + 0.5) * 1000));
          continue;
        }
      }
      if (attempt === 2) {
        return { ok: false, reason: 'other', error: err };
      }
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  return { ok: false, reason: 'rate_limited', error: new Error('exhausted retries') };
}
