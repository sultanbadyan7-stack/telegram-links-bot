import { Telegraf, Markup } from 'telegraf';
import { Redis } from '@upstash/redis';

const bot = new Telegraf(process.env.BOT_TOKEN);
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const ADMIN_ID = Number(process.env.ADMIN_ID);
const LINKS_KEY = 'saved_links';

async function getLinks() {
  const links = await redis.get(LINKS_KEY);
  return Array.isArray(links) ? links : [];
}

bot.start((ctx) => {
  ctx.reply(
    'مرحباً بك في مكتبة الروابط!\nاختر من الأزرار بالأسفل أو استخدم الأوامر:\n/links - عرض جميع الروابط\n/search كلمة - البحث في الروابط',
    Markup.inlineKeyboard([
      [Markup.button.callback('📚 عرض جميع الروابط', 'show_all_links')],
    ])
  );
});

bot.command('links', async (ctx) => {
  await sendLinksList(ctx);
});

bot.action('show_all_links', async (ctx) => {
  await ctx.answerCbQuery();
  await sendLinksList(ctx);
});

async function sendLinksList(ctx) {
  const links = await getLinks();
  if (links.length === 0) {
    return ctx.reply('لا توجد روابط محفوظة حالياً.');
  }

  let message = '📌 *قائمة الروابط المحفوظة:*\n\n';
  links.forEach((item, index) => {
    message += `${index + 1}. *${item.title}*\n🔗 ${item.url}\n\n`;
  });

  await ctx.reply(message, {
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
  });
}

bot.command('search', async (ctx) => {
  const query = ctx.message.text.replace('/search', '').trim().toLowerCase();
  if (!query) {
    return ctx.reply('اكتب كلمة البحث بعد الأمر، مثال:\n`/search تصميم`', {
      parse_mode: 'Markdown',
    });
  }

  const links = await getLinks();
  const results = links.filter(
    (item) =>
      item.title.toLowerCase().includes(query) ||
      item.url.toLowerCase().includes(query)
  );

  if (results.length === 0) {
    return ctx.reply(`لم أجد نتائج مطابقة لـ "${query}".`);
  }

  let message = `🔍 *نتائج البحث عن "${query}":*\n\n`;
  results.forEach((item, index) => {
    message += `${index + 1}. *${item.title}*\n🔗 ${item.url}\n\n`;
  });

  await ctx.reply(message, {
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
  });
});

bot.command('add', async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.reply('عذراً، هذا الأمر مخصص لصاحب البوت فقط.');
  }

  const input = ctx.message.text.replace('/add', '').trim();
  const parts = input.split('|').map((s) => s.trim());

  if (parts.length < 2 || !parts[0] || !parts[1].startsWith('http')) {
    return ctx.reply(
      'صيغة الإضافة غير صحيحة. استخدم الفاصل `|` كالتالي:\n`/add اسم الموقع | https://example.com`',
      { parse_mode: 'Markdown' }
    );
  }

  const [title, url] = parts;
  const links = await getLinks();
  links.push({ title, url });

  await redis.set(LINKS_KEY, links);
  await ctx.reply(`✅ تم حفظ الرابط بنجاح:\n*${title}*\n${url}`, {
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
  });
});

bot.command('delete', async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.reply('عذراً، هذا الأمر مخصص لصاحب البوت فقط.');
  }

  const num = parseInt(ctx.message.text.replace('/delete', '').trim(), 10);
  const links = await getLinks();

  if (isNaN(num) || num < 1 || num > links.length) {
    return ctx.reply('أدخل رقم الرابط الصحيح من قائمة /links، مثال:\n`/delete 1`', {
      parse_mode: 'Markdown',
    });
  }

  const removed = links.splice(num - 1, 1)[0];
  await redis.set(LINKS_KEY, links);
  await ctx.reply(`🗑️ تم حذف: *${removed.title}*`, { parse_mode: 'Markdown' });
});

export default async function handler(req, res) {
  if (req.method === 'POST') {
    try {
      await bot.handleUpdate(req.body);
      return res.status(200).json({ ok: true });
    } catch (error) {
      console.error('Webhook Error:', error);
      return res.status(500).json({ error: 'Failed to handle update' });
    }
  }
  return res.status(200).send('Bot is running!');
}
