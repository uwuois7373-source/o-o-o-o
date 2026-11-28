import { logger } from './logger.js';

// ==========================================
// إعدادات أوامر الإدارة
// ==========================================

// أول رول يقدر يستخدم الأوامر (وأي رول فوقه يقدر)
const STAFF_ROLE_ID = '1414751141706731691';

// الروم الصوتي اللي يسحب له أمر "سحب"
const PULL_VOICE_CHANNEL_ID = '1391735874924052560';

const MOD = '<:moderator:1519524179396005908>';
const MAX_CLEAR = 1000;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;      // 10 دقايق لو ما حددت مدة
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000; // أقصى مدة يسمح فيها ديسكورد (28 يوم)

// الكلمات اللي تشغّل كل أمر (تقدر تغيرها أو تضيف كلمات)
const WORDS = {
  ban: ['تف', 'بان'],
  clear: ['مسح'],
  role: ['رول'],
  timeout: ['سكت', 'ميوت'],
  pull: ['سحب'],
};

// ==========================================
// دوال مساعدة
// ==========================================

function say(message, text) {
  return message.channel
    .send({ content: `${MOD} ${text}`, allowedMentions: { parse: [] } })
    .catch(() => null);
}

// هل الشخص عنده الرول المطلوب أو رول فوقه؟
function isStaff(member) {
  if (!member) return false;
  if (member.guild.ownerId === member.id) return true;
  const base = member.guild.roles.cache.get(STAFF_ROLE_ID);
  if (!base) return member.roles.cache.has(STAFF_ROLE_ID);
  return member.roles.highest.position >= base.position;
}

// هل المنفّذ يقدر يتصرف على الهدف (رتبته أعلى من رتبة الهدف)؟
function canActOn(author, target) {
  if (author.guild.ownerId === author.id) return true;
  if (target.id === target.guild.ownerId) return false;
  return author.roles.highest.position > target.roles.highest.position;
}

// يجيب أول عضو منشنه الشخص
async function getTarget(message) {
  const user = message.mentions.users.first();
  if (!user) return null;
  const cached = message.mentions.members?.get(user.id);
  if (cached) return cached;
  return message.guild.members.fetch(user.id).catch(() => null);
}

// يحول 10m / 2h / 1d / 30s (أو بالعربي: د / س / ي / ث) إلى ميلي ثانية
function parseDuration(text) {
  if (!text) return DEFAULT_TIMEOUT_MS;
  const m = text.trim().toLowerCase().match(/^(\d+)\s*(s|m|h|d|ث|د|س|ي)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] || 'm';
  const mult = {
    s: 1000, 'ث': 1000,
    m: 60000, 'د': 60000,
    h: 3600000, 'س': 3600000,
    d: 86400000, 'ي': 86400000,
  }[unit];
  const ms = n * mult;
  if (!ms || ms <= 0) return null;
  return Math.min(ms, MAX_TIMEOUT_MS);
}

function formatDuration(ms) {
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const parts = [];
  if (d) parts.push(`${d} يوم`);
  if (h) parts.push(`${h} ساعة`);
  if (m) parts.push(`${m} دقيقة`);
  if (s && !d && !h) parts.push(`${s} ثانية`);
  return parts.join(' و ') || '0';
}

// ==========================================
// الأوامر
// ==========================================

// تف @عضو  →  حظر
async function cmdBan(message) {
  const user = message.mentions.users.first();
  if (!user) return false; // بدون منشن نتجاهل

  if (user.id === message.author.id) return say(message, '**ما تقدر تحظر نفسك**');
  if (user.id === message.client.user.id) return say(message, '**ما أقدر أحظر نفسي**');

  const target = await getTarget(message);
  if (target) {
    if (!canActOn(message.member, target)) {
      return say(message, '**ما تقدر تحظر عضو رتبته مثل رتبتك أو أعلى**');
    }
    if (!target.bannable) {
      return say(message, '**ما أقدر أحظره، رتبته أعلى من رتبة البوت أو ما عندي صلاحية**');
    }
  }

  await message.guild.members.ban(user.id, { reason: `Banned by ${message.author.tag}` });
  return say(message, `**تم حظر <@${user.id}> بنجاح**`);
}

// مسح 500  →  يمسح عدد رسائل (لين 1000)
async function cmdClear(message, args) {
  const n = parseInt(args[0], 10);
  if (!n || n < 1) {
    return say(message, `**الاستخدام:** \`مسح 100\` (من 1 إلى ${MAX_CLEAR} رسالة)`);
  }

  const amount = Math.min(n, MAX_CLEAR);
  await message.delete().catch(() => {});

  let total = 0;
  let remaining = amount;

  while (remaining > 0) {
    const batch = Math.min(remaining, 100);
    const deleted = await message.channel.bulkDelete(batch, true);
    total += deleted.size;
    if (deleted.size < batch) break; // خلصت الرسائل أو باقي رسائل أقدم من 14 يوم
    remaining -= deleted.size;
  }

  const notice = await say(message, `**تم مسح ${total} رسالة**`);
  setTimeout(() => notice?.delete().catch(() => {}), 5000);
  return true;
}

// رول @عضو @رول  →  يعطي الرول
async function cmdRole(message) {
  const role = message.mentions.roles.first();
  const target = role ? await getTarget(message) : null;

  if (!role || !target) {
    return say(
      message,
      '**طريقة الاستخدام:**\n' +
      'اكتب `رول` ثم منشن العضو ثم منشن الرول.\n' +
      'مثال: `رول @العضو @الرول`\n' +
      'وبيعطيه البوت الرول.',
    );
  }

  const isOwner = message.guild.ownerId === message.author.id;

  if (role.managed || role.id === message.guild.id) {
    return say(message, '**هذا الرول ما ينعطى (رول بوت أو @everyone)**');
  }
  if (!isOwner && role.position >= message.member.roles.highest.position) {
    return say(message, '**ما تقدر تعطي رول رتبته مثل رتبتك أو أعلى**');
  }
  if (!role.editable) {
    return say(message, '**ما أقدر أعطي هذا الرول، رتبته أعلى من رتبة البوت**');
  }
  if (target.roles.cache.has(role.id)) {
    return say(message, `**<@${target.id}> عنده الرول <@&${role.id}> من قبل**`);
  }

  await target.roles.add(role, `Role given by ${message.author.tag}`);
  return say(message, `**تم إعطاء <@&${role.id}> لـ <@${target.id}>**`);
}

// سكت @عضو 10m  /  ميوت @عضو 1h  →  تايم أوت
async function cmdTimeout(message, args) {
  const target = await getTarget(message);
  if (!target) return false; // بدون منشن نتجاهل

  if (target.id === message.author.id) return say(message, '**ما تقدر تسكّت نفسك**');

  if (!canActOn(message.member, target)) {
    return say(message, '**ما تقدر تسكّت عضو رتبته مثل رتبتك أو أعلى**');
  }
  if (!target.moderatable) {
    return say(message, '**ما أقدر أسكّته، رتبته أعلى من رتبة البوت أو ما عندي صلاحية**');
  }

  const durationArg = args.find(a => !a.startsWith('<@'));
  const ms = parseDuration(durationArg);
  if (!ms) {
    return say(message, '**مدة غير صحيحة.** أمثلة: `سكت @العضو 10m` أو `1h` أو `2d` (m دقايق، h ساعات، d أيام)');
  }

  await target.timeout(ms, `Timeout by ${message.author.tag}`);
  return say(message, `**تم إسكات <@${target.id}> لمدة ${formatDuration(ms)}**`);
}

// سحب @عضو  →  يسحبه للروم الصوتي
async function cmdPull(message) {
  const target = await getTarget(message);
  if (!target) return false; // بدون منشن نتجاهل

  const channel =
    message.guild.channels.cache.get(PULL_VOICE_CHANNEL_ID) ||
    (await message.guild.channels.fetch(PULL_VOICE_CHANNEL_ID).catch(() => null));

  if (!channel) return say(message, '**ما لقيت الروم الصوتي، تأكد من الايدي**');

  if (!target.voice.channel) {
    return say(message, '**العضو مو داخل روم صوتي، ما أقدر أسحبه**');
  }

  await target.voice.setChannel(channel, `Pulled by ${message.author.tag}`);
  return say(message, `**تم سحب <@${target.id}> إلى <#${channel.id}>**`);
}

const HANDLERS = {
  ban: cmdBan,
  clear: cmdClear,
  role: cmdRole,
  timeout: cmdTimeout,
  pull: cmdPull,
};

// كلمة → أمر
const LOOKUP = new Map();
for (const [name, words] of Object.entries(WORDS)) {
  for (const w of words) LOOKUP.set(w, HANDLERS[name]);
}

// ==========================================
// الدالة الرئيسية: ترجع true لو تعاملت مع الرسالة
// ==========================================
export async function handleModerationCommand(message) {
  try {
    const [cmd, ...args] = message.content.trim().split(/\s+/);
    const handler = LOOKUP.get(cmd);
    if (!handler) return false;

    // غير الإدارة: نتجاهل بدون أي رد
    if (!isStaff(message.member)) return false;

    const result = await handler(message, args);
    return result !== false;
  } catch (error) {
    logger.error('Error handling moderation command:', error);
    await say(message, '**صار خطأ وأنا أنفذ الأمر، غالباً صلاحيات البوت ناقصة**');
    return true;
  }
}
