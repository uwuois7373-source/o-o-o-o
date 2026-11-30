import { Events, EmbedBuilder, AttachmentBuilder } from 'discord.js';
import { logger } from '../utils/logger.js';
import { parsePrefixCommand } from '../utils/prefixParser.js';
import { supportsPrefixExecution, executePrefixCommand, resolvePrefixAccessKey } from '../utils/messageAdapter.js';
import { resolveCommandAlias, resolveSubcommandAlias } from '../config/commands/commandAliases.js';
import { getPrefixRestriction } from '../config/commands/prefixRestrictions.js';
import { getGuildConfig } from '../services/config/guildConfig.js';
import { getCommandPrefix, getBotMessage, isBotOwner, isCommandCategoryEnabled, isMaintenanceMode } from '../config/bot.js';
import { enforceAbuseProtection, formatCooldownDuration } from '../utils/abuseProtection.js';
import { createEmbed } from '../utils/embeds.js';
import { isCommandEnabled } from '../services/commandAccessService.js';
import { buildVoteRow } from '../utils/suggestionVotes.js';
import * as interactionCreateModule from './interactionCreate.js';
import { joinStayChannel } from '../utils/voiceKeeper.js';
import { sendFeedbackPanel, sendFeedbackStats } from '../utils/feedbackSystem.js';

// ==========================================
// إعدادات نظام الاقتراحات
// ==========================================
const SUGGESTION_CHANNEL_ID = '1437792846907183165';

// رومات العروض (أي روم تضيف ايديه هنا يشتغل فيه نظام العروض)
const OFFERS_CHANNEL_IDS = new Set([
  '1435618260581355603',
  '1525244109470695555',
  '1525308016730312714',
  '1525243825121923383',
  '1525243892264472729',
  '1509592290300137683',
  '1524895972763766845',
]);

// إيموجي يظهر في بداية نص الاقتراح وأوامر الإدارة
const START_EMOJI_FULL = '<:moderator:1519524179396005908>';
const MOD = START_EMOJI_FULL;

// المنطقة الزمنية للوقت اللي يظهر في أسفل الاقتراح (غيّرها لو تبي)
const SUGGESTION_TIMEZONE = 'Asia/Riyadh';

// ==========================================
// إعدادات أوامر الإدارة
// ==========================================

// الرول الوحيد اللي يقدر يستخدم أوامر الإدارة (بدون الرولات اللي فوقه)
const STAFF_ROLE_ID = '1414751141706731691';

// الروم الصوتي اللي يسحب له أمر "سحب"
const PULL_VOICE_CHANNEL_ID = '1391735874924052560';

const MAX_CLEAR = 1000;
const MAX_CLEAR_PAGES = 30;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;

// الكلمات اللي تشغّل كل أمر
const WORDS = {
  ban: ['تف', 'بان'],
  clear: ['مسح'],
  role: ['رول'],
  timeout: ['سكت', 'ميوت'],
  pull: ['سحب'],
  join: ['ادخل'],
  feedbackPanel: ['فيدباك'],
  feedbackStats: ['تقييمات'],
};

// ==========================================
// نقطة الدخول الرئيسية للحدث
// ==========================================
export default {
  name: Events.MessageCreate,
  async execute(message, client) {
    try {
      if (!message || message.author?.bot || !message.guild) return;

      // 0. أوامر الإدارة أول شي (تشتغل في أي روم، حتى العروض والاقتراحات)
      if (await handleModerationCommand(message)) return;

      // 0.5 نظام الاقتراحات
      if (message.channel.id === SUGGESTION_CHANNEL_ID) {
        await handleSuggestion(message);
        return;
      }

      // 0.7 نظام العروض (كل رومات العروض) - لصاحب الرول فقط
      if (OFFERS_CHANNEL_IDS.has(message.channel.id)) {
        if (isStaff(message.member) && typeof interactionCreateModule.handleOffer === 'function') {
          await interactionCreateModule.handleOffer(message);
        }
        return;
      }

      // 1. معالج الردود التلقائية
      handleAutoResponse(message);

      // 2. معالج الأوامر العادية
      await handlePrefixCommand(message, client);
    } catch (error) {
      logger.error('Error in messageCreate event:', error);
    }
  },
};

// ==========================================
// دالة الاقتراحات
// ==========================================
async function handleSuggestion(message) {
  try {
    const rawText = (message.content || '').trim();
    if (!rawText && message.attachments.size === 0) return;

    const displayName = message.member?.displayName || message.author.username;
    const avatar = message.author.displayAvatarURL({ extension: 'png', size: 256 });
    const unix = Math.floor(Date.now() / 1000);

    const footerDate = new Date()
      .toLocaleString('en-GB', {
        timeZone: SUGGESTION_TIMEZONE,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      .replace(',', '');

    const safeText = (rawText || '—').replace(/`/g, 'ˋ').slice(0, 1000);

    const embed = new EmbedBuilder()
      .setColor(0x2b2d31)
      .setTitle(`${START_EMOJI_FULL} **New Suggestion!**`)
      .addFields(
        { name: '**Status**', value: '**Under Review**', inline: true },
        { name: '**User**', value: `**<@${message.author.id}>**`, inline: true },
        { name: '**Time**', value: `**<t:${unix}:f>**`, inline: true },
        { name: '**Suggestion**', value: `\`\`\`\n${safeText}\n\`\`\`` },
      )
      .setFooter({
        text: `Suggestion sent by : ${displayName} • ${footerDate}`,
        iconURL: avatar,
      });

    const files = [];
    const image = message.attachments.find(a => a.contentType?.startsWith('image/'));
    if (image) {
      const ext = (image.name?.split('.').pop() || 'png').toLowerCase();
      const fileName = `suggestion.${ext}`;
      files.push(new AttachmentBuilder(image.url, { name: fileName }));
      embed.setThumbnail(`attachment://${fileName}`);
    } else {
      embed.setThumbnail(avatar);
    }

    await message.channel.send({
      embeds: [embed],
      components: [buildVoteRow(0, 0)],
      files,
    });
    await message.delete().catch(() => {});
  } catch (error) {
    logger.error('Error handling suggestion:', error);
  }
}

// ==========================================
// دوال مساعدة لأوامر الإدارة
// ==========================================
function say(message, text) {
  return message.channel
    .send({ content: `${MOD} ${text}`, allowedMentions: { parse: [] } })
    .catch(() => null);
}

function isStaff(member) {
  if (!member) return false;
  return Boolean(member.roles?.cache?.has(STAFF_ROLE_ID));
}

function canActOn(author, target) {
  if (!author || !target) return false;
  if (author.guild.ownerId === author.id) return true;
  if (target.id === target.guild.ownerId) return false;
  return author.roles.highest.position > target.roles.highest.position;
}

async function getTarget(message) {
  const user = message.mentions.users.first();
  if (!user) return null;
  const cached = message.mentions.members?.get(user.id);
  if (cached) return cached;
  return message.guild.members.fetch(user.id).catch(() => null);
}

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
// أوامر الإدارة
// ==========================================

async function cmdBan(message) {
  const user = message.mentions.users.first();
  if (!user) return false;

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

async function cmdClear(message, args) {
  const n = parseInt(args[0], 10);
  if (!n || n < 1) {
    return say(message, `**الاستخدام:** \`مسح 100\` (من 1 إلى ${MAX_CLEAR} رسالة)`);
  }

  const amount = Math.min(n, MAX_CLEAR);
  await message.delete().catch(() => {});

  let total = 0;
  let remaining = amount;
  let lastId;
  let pages = 0;

  while (remaining > 0 && pages < MAX_CLEAR_PAGES) {
    pages++;

    const fetched = await message.channel.messages.fetch({
      limit: 100,
      ...(lastId ? { before: lastId } : {}),
    });
    if (fetched.size === 0) break;

    lastId = fetched.last().id;

    const userMessages = fetched
      .filter(m => !m.author?.bot)
      .first(remaining);

    if (userMessages.length === 0) continue;

    const deleted = await message.channel.bulkDelete(userMessages, true);
    if (!deleted || deleted.size === 0) break;

    total += deleted.size;
    remaining -= deleted.size;
  }

  const notice = await say(message, `**تم مسح ${total} رسالة (بدون المساس برسائل البوتات)**`);
  setTimeout(() => notice?.delete().catch(() => {}), 5000);
  return true;
}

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
    return say(message, '**ما تقدر تع
