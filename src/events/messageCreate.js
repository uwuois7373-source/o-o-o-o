import { Events, EmbedBuilder, AttachmentBuilder, PermissionsBitField } from 'discord.js';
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

// ==========================================
// إعدادات نظام الاقتراحات
// ==========================================
const SUGGESTION_CHANNEL_ID = '1437792846907183165';

// ==========================================
// إعدادات نظام العروض (بسيط: خط تحت كل منتج)
// ==========================================
const OFFERS_CHANNEL_IDS = new Set([
  '1435618260581355603',
  '1525244109470695555',
  '1525308016730312714',
  '1525243825121923383',
  '1525243892264472729',
  '1509592290300137683',
  '1524895972763766845',
]);

const DIVIDER_LINE_GIF =
  'https://cdn.discordapp.com/attachments/1391737614926614588/1555914383253708850/standard-1.gif?backend=b2&ex=6ac2ea70&is=6ac198f0&hm=15533f388cc6ffddc683615e6f416376bd0bd16b83a7ec36e905c0037bc320d7&';

const START_EMOJI_FULL = '<:moderator:1519524179396005908>';
const SUGGESTION_TIMEZONE = 'Asia/Riyadh';

// ==========================================
// إعدادات الصلاحيات والأوامر الإدارية السريعة
// ==========================================
const REQUIRED_ROLE_ID = '1414751141706731691'; // هذا الرول وأي رول أعلى منه فقط يمكنه استخدام الأوامر
const TARGET_VOICE_CHANNEL_ID = '1391735874924052560'; // روم السحب الصوتي

const TAFADDAL_REPLY = `> **السلام عليڪم**
> **هـنـا طـاقـم عمـل**

> **معـڪ الـعضو <@1382453552081010709> ڪيف يمكـنـني خدمتك :**
https://cdn.discordapp.com/attachments/1399176418415607870/1468651951339339796/1339174610775703626.gif?ex=6984cc37&is=69837ab7&hm=72ae6401246f68cb693b3517d083d6d3ffcfc00ff35d561f5c7628cf48469052&`;

const CLAN_TAG_REPLY = '𝐃𝐳𝐓𝐩 |';

export default {
  name: Events.MessageCreate,
  async execute(message, client) {
    try {
      // تجاهل البوتات والرسائل الخاصة
      if (message.author.bot || !message.guild) return;

      // 0. نظام الاقتراحات
      if (message.channel.id === SUGGESTION_CHANNEL_ID) {
        await handleSuggestion(message);
        return;
      }

      // 0.5 نظام العروض
      if (OFFERS_CHANNEL_IDS.has(message.channel.id)) {
        await handleOffer(message);
        return;
      }

      // 1. معالج الردود التلقائية (يعمل فوراً)
      handleAutoResponse(message);

      // 1.5 معالج الأوامر الإدارية المباشرة (حسب الرتبة المحددة وما فوقها)
      const handledStaffCommand = await handleStaffDirectCommands(message);
      if (handledStaffCommand) return;

      // 2. معالج الأوامر العادية
      await handlePrefixCommand(message, client);
    } catch (error) {
      logger.error('Error in messageCreate event:', error);
    }
  },
};

// ==========================================
// التحقق من امتلاك الرتبة المطلوبة أو أعلى منها
// ==========================================
function hasRequiredRoleOrHigher(member, guild) {
  if (!member || !guild) return false;
  if (member.id === guild.ownerId || member.permissions.has(PermissionsBitField.Flags.Administrator)) {
    return true;
  }

  const requiredRole = guild.roles.cache.get(REQUIRED_ROLE_ID);
  if (!requiredRole) {
    // في حال لم تكن الرتبة موجودة في الكاش، نتحقق مباشرة من وجود ID الرتبة أو رتبة أعلى
    return member.roles.cache.has(REQUIRED_ROLE_ID);
  }

  return member.roles.highest.position >= requiredRole.position;
}

// ==========================================
// دالة الأوامر الإدارية المباشرة
// ==========================================
async function handleStaffDirectCommands(message) {
  try {
    const content = message.content.trim();
    if (!content) return false;

    const parts = content.split(/\s+/);
    const cmd = parts[0].toLowerCase();

    const staffCommands = new Set(['تف', 'مسح', 'رول', 'سكت', 'سحب']);
    if (!staffCommands.has(cmd)) return false;

    // التحقق من أن العضو يملك الرتبة المطلوبة أو أعلى منها
    if (!hasRequiredRoleOrHigher(message.member, message.guild)) {
      await message.reply({
        content: `❌ هذا الأمر متاح فقط لأصحاب رتبة <@&${REQUIRED_ROLE_ID}> وما فوقها.`,
        allowedMentions: { parse: [] },
      }).catch(() => {});
      return true;
    }

    // 1. أمر البان: تف @عضو [السبب]
    if (cmd === 'تف') {
      const targetMember = message.mentions.members.first();
      if (!targetMember) {
        await message.reply('❌ منشن العضو الذي تريد حظره، مثال: `تف @عضو سبب الحظر`').catch(() => {});
        return true;
      }

      if (!targetMember.bannable) {
        await message.reply('❌ لا أستطيع حظر هذا العضو (رتبته أعلى من رتبتي أو يملك صلاحيات أعلى).').catch(() => {});
        return true;
      }

      const reason = parts.slice(2).join(' ').trim() || 'لم يتم تحديد سبب';
      await targetMember.ban({ reason: `${reason} | بواسطة ${message.author.tag}` });
      await message.reply(`✅ تم حظر **${targetMember.user.tag}** بنجاح.\n**السبب:** ${reason}`).catch(() => {});
      return true;
    }

    // 2. أمر المسح حتى 1000 رسالة بدون توقف
    if (cmd === 'مسح') {
      const amount = parseInt(parts[1], 10);
      if (!amount || isNaN(amount) || amount < 1 || amount > 1000) {
        await message.reply('❌ اكتب عدداً صحيحاً من الرسائل بين **1** و **1000**، مثال: `مسح 100`').catch(() => {});
        return true;
      }

      // حذف رسالة الأمر نفسها أولاً
      await message.delete().catch(() => {});

      let remaining = amount;
      let totalDeleted = 0;

      while (remaining > 0) {
        const batchSize = Math.min(remaining, 100);
        const fetched = await message.channel.messages.fetch({ limit: batchSize }).catch(() => null);
        if (!fetched || fetched.size === 0) break;

        // فلترة الرسائل الأحدث من 14 يوماً لأن bulkDelete لا يقبل الأقدم منها
        const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
        const deletable = fetched.filter(m => m.createdTimestamp > fourteenDaysAgo);

        if (deletable.size === 0) break;

        const deleted = await message.channel.bulkDelete(deletable, true).catch(() => null);
        const deletedCount = deleted ? deleted.size : 0;
        totalDeleted += deletedCount;

        if (deletedCount < batchSize) break;
        remaining -= deletedCount;

        // فاصل قصير جداً لتفادي rate limit وضمان الاستقرار
        if (remaining > 0) {
          await new Promise(resolve => setTimeout(resolve, 600));
        }
      }

      const confirmMsg = await message.channel.send(`🧹 تم مسح **${totalDeleted}** رسالة بنجاح.`).catch(() => null);
      if (confirmMsg) {
        setTimeout(() => confirmMsg.delete().catch(() => {}), 4000);
      }
      return true;
    }

    // 3. أمر الرول: رول @عضو @رتبة | أو رول فقط للشرح
    if (cmd === 'رول') {
      if (parts.length === 1) {
        await message.reply(
          `📌 **شرح أمر الرول:**\n` +
          `• لإعطاء رتبة لعضو، اكتب: \`رول @العضو @الرتبة\`\n` +
          `• تأكد أن رتبة البوت أعلى من الرتبة التي تريد إعطاؤها.`
        ).catch(() => {});
        return true;
      }

      const targetMember = message.mentions.members.first();
      const targetRole = message.mentions.roles.first();

      if (!targetMember || !targetRole) {
        await message.reply('❌ يجب منشن العضو والرتبة معاً، مثال: `رول @عضو @رتبة`\nأو اكتب `رول` فقط لمعرفة الشرح.').catch(() => {});
        return true;
      }

      const botMember = message.guild.members.me;
      if (botMember && targetRole.position >= botMember.roles.highest.position) {
        await message.reply('❌ لا أستطيع إعطاء هذه الرتبة لأنها أعلى من رتبتي أو مساوية لها.').catch(() => {});
        return true;
      }

      if (targetMember.roles.cache.has(targetRole.id)) {
        await message.reply(`ℹ️ العضو **${targetMember.user.tag}** يملك رتبة **${targetRole.name}** بالفعل.`).catch(() => {});
        return true;
      }

      await targetMember.roles.add(targetRole, `إعطاء رتبة بواسطة ${message.author.tag}`);
      await message.reply(`✅ تم إعطاء رتبة **${targetRole.name}** إلى **${targetMember.user.tag}**.`).catch(() => {});
      return true;
    }

    // 4. أمر التايم أوت: سكت @عضو [المدة] [السبب]
    if (cmd === 'سكت') {
      const targetMember = message.mentions.members.first();
      if (!targetMember) {
        await message.reply('❌ منشن العضو، مثال: `سكت @عضو 10m إزعاج` (المدد: `s` ثواني، `m` دقائق، `h` ساعات، `d` أيام)').catch(() => {});
        return true;
      }

      if (!targetMember.moderatable) {
        await message.reply('❌ لا أستطيع إعطاء تايم أوت لهذا العضو.').catch(() => {});
        return true;
      }

      let durationMs = 10 * 60 * 1000; // افتراضياً 10 دقائق
      let reasonStartIndex = 2;

      const durationArg = parts[2]?.toLowerCase();
      const durationMatch = durationArg?.match(/^(\d+)(s|m|h|d)$/);
      if (durationMatch) {
        const value = parseInt(durationMatch[1], 10);
        const unit = durationMatch[2];
        const multipliers = {
          s: 1000,
          m: 60 * 1000,
          h: 60 * 60 * 1000,
          d: 24 * 60 * 60 * 1000,
        };
        durationMs = value * multipliers[unit];
        reasonStartIndex = 3;
      }

      // الحد الأقصى للتايم أوت في ديسكورد 28 يوماً
      const maxTimeoutMs = 28 * 24 * 60 * 60 * 1000;
      if (durationMs <= 0 || durationMs > maxTimeoutMs) {
        await message.reply('❌ المدة يجب أن تكون بين ثانية واحدة و **28 يوماً**.').catch(() => {});
        return true;
      }

      const reason = parts.slice(reasonStartIndex).join(' ').trim() || 'لم يتم تحديد سبب';
      await targetMember.timeout(durationMs, `${reason} | بواسطة ${message.author.tag}`);
      await message.reply(`🔇 تم إعطاء **${targetMember.user.tag}** تايم أوت بنجاح.\n**السبب:** ${reason}`).catch(() => {});
      return true;
    }

    // 5. أمر السحب إلى الروم الصوتي: سحب @عضو
    if (cmd === 'سحب') {
      const targetMember = message.mentions.members.first();
      if (!targetMember) {
        await message.reply('❌ منشن العضو الذي تريد سحبه، مثال: `سحب @عضو`').catch(() => {});
        return true;
      }

      if (!targetMember.voice?.channel) {
        await message.reply('❌ العضو المذكور غير متواجد في أي روم صوتي حالياً.').catch(() => {});
        return true;
      }

      const voiceChannel = message.guild.channels.cache.get(TARGET_VOICE_CHANNEL_ID);
      if (!voiceChannel) {
        await message.reply('❌ الروم الصوتي المحدد غير موجود في السيرفر.').catch(() => {});
        return true;
      }

      await targetMember.voice.setChannel(voiceChannel, `سحب بواسطة ${message.author.tag}`);
      await message.reply(`🔊 تم سحب **${targetMember.user.tag}** إلى <#${TARGET_VOICE_CHANNEL_ID}> بنجاح.`).catch(() => {});
      return true;
    }

    return false;
  } catch (error) {
    logger.error('Error in handleStaffDirectCommands:', error);
    await message.reply('❌ حدث خطأ أثناء تنفيذ الأمر. تأكد من صلاحيات البوت وترتيب رتبه.').catch(() => {});
    return true;
  }
}

// ==========================================
// دالة العروض: الرسالة تبقى كما هي، والبوت يحط تحتها خط
// ==========================================
export async function handleOffer(message) {
  try {
    if (!message.content?.trim() && message.attachments.size === 0) return;
    await message.channel.send({ content: DIVIDER_LINE_GIF });
  } catch (error) {
    logger.error('Error in handleOffer:', error);
  }
}

// ==========================================
// دالة الاقتراحات
// ==========================================
async function handleSuggestion(message) {
  try {
    const rawText = message.content.trim();
    if (!rawText && message.attachments.size === 0) return;

    const displayName = message.member?.displayName || message.author.username;
    const avatar = message.author.displayAvatarURL({ extension: 'png', size: 256 });
    const unix = Math.floor(Date.now() / 1000);

    const footerDate = new Date().toLocaleString('en-GB', {
      timeZone: SUGGESTION_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).replace(',', '');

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
// دالة الرد التلقائي (نظيفة وتعمل بدون توقف)
// ==========================================
function handleAutoResponse(message) {
  try {
    const content = message.content.trim().toLowerCase();

    if (content === 'ip') {
      message.reply('144.217.62.159:7777').catch(() => {});
    } else if (content === 'fayt') {
      message.reply('pr.sampdroid.app:7777').catch(() => {});
    } else if (content === 'خط') {
      message.reply('https://cdn.discordapp.com/attachments/1391737614926614588/1555914383253708850/standard-1.gif?backend=b2&ex=6ac2ea70&is=6ac198f0&hm=15533f388cc6ffddc683615e6f416376bd0bd16b83a7ec36e905c0037bc320d7&').catch(() => {});
    } else if (content === 'رابط') {
      message.reply('𝐃𝐙  𝐓𝐎𝐏  | 𝐌𝐎𝐃𝐒  2𝐊\nhttps://discord.gg/CdGddfWQZq').catch(() => {});
    } else if (content === 'تفضل') {
      message.reply(TAFADDAL_REPLY).catch(() => {});
    } else if (content === 'شعار' || content === 'شعهار') {
      message.reply(CLAN_TAG_REPLY).catch(() => {});
    }
  } catch (error) {
    logger.error('Error handling auto response:', error);
  }
}

// ==========================================
// معالج أوامر البريفكس
// ==========================================
async function handlePrefixCommand(message, client) {
  try {
    const guildConfig = await getGuildConfig(client, message.guild.id);
    const prefix = guildConfig?.prefix || getCommandPrefix();
    const parsed = parsePrefixCommand(message.content, prefix);

    if (!parsed) return;

    let { commandName, args } = parsed;
    const musicPrefixShortcut = commandName.toLowerCase();
    const MUSIC_PREFIX_SHORTCUTS = new Set(['leave', 'pause', 'resume', 'skip', 'stop', 'volume']);
    if (MUSIC_PREFIX_SHORTCUTS.has(musicPrefixShortcut)) {
      commandName = 'music';
      args = [musicPrefixShortcut, ...args];
    }

    const resolvedCommandName = resolveCommandAlias(commandName);
    const command = client.commands.get(resolvedCommandName);

    if (!command) return;

    if (isMaintenanceMode() && !isBotOwner(message.author.id)) {
      await message.channel.send({
        embeds: [createEmbed({
          title: 'Maintenance Mode',
          description: getBotMessage('maintenanceMode'),
          color: 'warning',
        })],
      }).catch(() => {});
      return;
    }

    if (!isCommandCategoryEnabled(command.category)) {
      await message.channel.send({
        embeds: [createEmbed({
          title: 'Feature Disabled',
          description: getBotMessage('commandDisabled'),
          color: 'error',
        })],
      }).catch(() => {});
      return;
    }

    const restriction = getPrefixRestriction(command, args, resolveSubcommandAlias);
    if (!supportsPrefixExecution(command) || restriction.blocked) {
      if (restriction.blocked && restriction.reason) {
        const embed = createEmbed({
          title: 'Slash Command Only',
          description: `${restriction.reason}\nUse \`/${resolvedCommandName}\` instead.`,
          color: 'info',
        });
        await message.channel.send({ embeds: [embed] }).catch(() => {});
      }
      return;
    }

    if (!(await isCommandEnabled(client, message.guild.id, resolvePrefixAccessKey(command.data, args), command.category))) {
      const embed = createEmbed({
        title: 'Command Disabled',
        description: 'This command has been disabled for this server.',
        color: 'error',
      });
      await message.channel.send({ embeds: [embed] }).catch(() => {});
      return;
    }

    const mockInteractionForProtection = {
      guildId: message.guild.id,
      user: message.author,
    };
    const abuseProtection = await enforceAbuseProtection(
      mockInteractionForProtection,
      command,
      resolvedCommandName,
    );
    if (!abuseProtection.allowed) {
      const formattedCooldown = formatCooldownDuration(abuseProtection.remainingMs);
      const embed = createEmbed({
        title: 'Command Cooldown',
        description: `This command is on cooldown. Please wait ${formattedCooldown} before trying again.`,
        color: 'error',
      });
      await message.channel.send({ embeds: [embed] }).catch(() => {});
      return;
    }

    await executePrefixCommand(command, message, args, client, prefix, guildConfig);
  } catch (error) {
    logger.error('Error handling prefix command:', error);
  }
}
