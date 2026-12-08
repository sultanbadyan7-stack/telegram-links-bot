import { Telegraf, Markup } from 'telegraf';
import { Redis } from '@upstash/redis';

const bot = new Telegraf(process.env.BOT_TOKEN);
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const ADMIN_ID = Number(process.env.ADMIN_ID);
const LINKS_KEY = 'public_links';
const COOLDOWN_SECONDS = 5; // الحد الزمني بالثواني بين كل ضغطة زر

// التحقق من الحد الزمني لكل ضغطة زر (مستثنى للمشرف)
async function checkButtonCooldown(userId) {
  if (userId === ADMIN_ID) return { allowed: true };

  const key = `btn_cooldown:${userId}`;
  const setResult = await redis.set(key, '1', { nx: true, ex: COOLDOWN_SECONDS });

  if (setResult === null) {
    const ttl = await redis.ttl(key);
    return { allowed: false, remaining: ttl > 0 ? ttl : COOLDOWN_SECONDS };
  }
  return { allowed: true };
}

// أزرار القائمة الرئيسية
function buildMainKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📚 عرض الروابط', 'show_links')],
  ]);
}

// أزرار الروابط المحفوظة
async function buildLinksKeyboard() {
  const links = (await redis.get(LINKS_KEY)) || [];
  if (links.length === 0) {
    return {
      text: '📭 لا توجد روابط حالياً.',
      keyboard: Markup.inlineKeyboard([
        [Markup.button.callback('🔄 تحديث', 'show_links')],
        [Markup.button.callback('🏠 الرئيسية', 'go_home')],
      ]),
    };
  }

  const buttons = links.map((item) => [
    Markup.button.url(`🔗 ${item.title}`, item.url),
  ]);
  buttons.push([
    Markup.button.callback('🔄 تحديث', 'show_links'),
    Markup.button.callback('🏠 الرئيسية', 'go_home'),
  ]);

  return {
    text: `📌 اختر من الأزرار التالية (${links.length}):`,
    keyboard: Markup.inlineKeyboard(buttons),
  };
}

// الضغط على زر عرض الروابط
bot.action('show_links', async (ctx) => {
  const limit = await checkButtonCooldown(ctx.from.id);
  if (!limit.allowed) {
    return ctx.answerCbQuery(
      `⏳ انتظر ${limit.remaining} ثوانٍ قبل الضغط مرة أخرى`,
      { show_alert: true }
    );
  }

  await ctx.answerCbQuery();
  const { text, keyboard } = await buildLinksKeyboard();
  try {
    await ctx.editMessageText(text, keyboard);
  } catch (_) {}
});

// الضغط على زر الرئيسية
bot.action('go_home', async (ctx) => {
  const limit = await checkButtonCooldown(ctx.from.id);
  if (!limit.allowed) {
    return ctx.answerCbQuery(
      `⏳ انتظر ${limit.remaining} ثوانٍ قبل الضغط مرة أخرى`,
      { show_alert: true }
    );
  }

  await ctx.answerCbQuery();
  try {
    await ctx.editMessageText('👇 التفاعل متاح عبر الأزرار فقط:', buildMainKeyboard());
  } catch (_) {}
});

// أوامر المشرف فقط
bot.command('start', async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) {
    // للزائر: نعرض الأزرار فقط عند بدء المحادثة
    return ctx.reply('👇 اختر من الأزرار:', buildMainKeyboard());
  }

  await ctx.reply(
    '👋 أهلاً بالمشرف!\n• `/add العنوان | الرابط`\n• `/delete رقم_الرابط`',
    { parse_mode: 'Markdown', ...buildMainKeyboard() }
  );
});

bot.command('add', async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return;

  const input = ctx.message.text.replace('/add', '').trim();
  const parts = input.split('|').map((s) => s.trim());

  if (parts.length !== 2 || !parts[0] || !parts[1].startsWith('http')) {
    return ctx.reply('⚠️ الصيغة: `/add العنوان | https://example.com`', {
      parse_mode: 'Markdown',
    });
  }

  const links = (await redis.get(LINKS_KEY)) || [];
  links.push({ title: parts[0], url: parts[1] });
  await redis.set(LINKS_KEY, links);

  await ctx.reply(`✅ تمت الإضافة: *${parts[0]}*`, { parse_mode: 'Markdown' });
});

bot.command('delete', async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return;

  const links = (await redis.get(LINKS_KEY)) || [];
  const index = parseInt(ctx.message.text.replace('/delete', '').trim(), 10) - 1;

  if (isNaN(index) || index < 0 || index >= links.length) {
    const list = links.map((l, i) => `${i + 1}. ${l.title}`).join('\n') || 'لا توجد روابط.';
    return ctx.reply(`⚠️ حدد رقم الرابط الصحيح:\n\n${list}`);
  }

  const removed = links.splice(index, 1)[0];
  await redis.set(LINKS_KEY, links);
  await ctx.reply(`🗑️ تم حذف: *${removed.title}*`, { parse_mode: 'Markdown' });
});

// تجاهل أي رسالة أو أمر آخر يرسله المستخدم العادي (لا يرد البوت على الكتابة الحرة)
bot.on('message', async (ctx) => {
  if (ctx.from.id === ADMIN_ID) return;
  try {
    await ctx.deleteMessage();
  } catch (_) {}
});

export default async function handler(req, res) {
  if (req.method === 'POST') {
    try {
      await bot.handleUpdate(req.body);
      return res.status(200).send('OK');
    } catch (err) {
      console.error('Webhook Error:', err);
      return res.status(500).send('Error');
    }
  }
  return res.status(200).send('Bot is running!');
}
