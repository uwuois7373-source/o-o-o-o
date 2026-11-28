import {
  Events,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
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
// إعدادات نظام الاقتراحات والعروض
// ==========================================
const SUGGESTION_CHANNEL_ID = '1437792846907183165';

// روم العروض
const OFFERS_CHANNEL_ID = '1435618260581355603';

// رول منشن العروض فقط (بدون @everyone)
const OFFER_ROLE_ID = '1436475409267949678';

// خط فاصل العروض (GIF)
const DIVIDER_LINE_GIF =
  'https://cdn.discordapp.com/attachments/1391737614926614588/1555914383253708850/standard-1.gif?backend=b2&ex=6ac2ea70&is=6ac198f0&hm=15533f388cc6ffddc683615e6f416376bd0bd16b83a7ec36e905c0037bc320d7&';

// ألوان عشوائية لإيمبد العروض
const OFFER_RANDOM_COLORS = [
  0xff0000,
  0xffaa00,
  0x00d166,
  0x3498db,
  0x9b59b6,
  0xe91e63,
  0xf1c40f,
];

function getRandomOfferColor() {
  return OFFER_RANDOM_COLORS[Math.floor(Math.random() * OFFER_RANDOM_COLORS.length)];
}

// إيموجي يظهر في بداية نص الاقتراح
const START_EMOJI_FULL = '<:moderator:1519524179396005908>';

// المنطقة الزمنية للوقت اللي يظهر في أسفل الاقتراح (غيّرها لو تبي)
const SUGGESTION_TIMEZONE = 'Asia/Riyadh';

export default {
  name: Events.MessageCreate,
  async execute(message, client) {
    try {
      // تجاهل البوتات والرسائل الخاصة
      if (message.author.bot || !message.guild) return;

      // 0. نظام الاقتراحات
      if (message.channel.id === SUGGESTION_CHANNEL_ID) {
        await handleSuggestion(message);
        return; // ما نكمل للردود التلقائية أو الأوامر داخل روم الاقتراحات
      }

      // 0.5 نظام العروض
      if (message.channel.id === OFFERS_CHANNEL_ID) {
        await handleOffer(message);
        return;
      }

      // 1. معالج الردود التلقائية (يعمل فوراً)
      handleAutoResponse(message);

      // 2. معالج الأوامر العادية
      await handlePrefixCommand(message, client);
    } catch (error) {
      logger.error('Error in messageCreate event:', error);
    }
  },
};

// ==========================================
// دالة العروض
// ==========================================
export async function handleOffer(message) {
  try {
    const offerText = message.content?.trim() || '—';
    const randomColor = getRandomOfferColor();

    const embed = new EmbedBuilder()
      .setColor(randomColor)
      .setDescription(
        `<@&${OFFER_ROLE_ID}>\n___\n<@&${OFFER_ROLE_ID}>\n${offerText}\n___`
      );

    const orderUrl =
      process.env.OFFER_ORDER_URL || `https://discord.com/channels/${message.guild.id}`;

    const orderRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Order Now')
        .setStyle(ButtonStyle.Link)
        .setURL(orderUrl),
    );

    const actionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`offer_info:${message.author.id}`)
        .setLabel('Offer Information')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`offer_delete:${message.author.id}`)
        .setLabel('Delete Offer')
        .setStyle(ButtonStyle.Danger),
    );

    await message.channel.send({
      content: null,
      embeds: [embed],
      components: [orderRow, actionRow],
      allowedMentions: {
        roles: [OFFER_ROLE_ID],
        users: [],
        parse: [],
      },
    });

    if (DIVIDER_LINE_GIF) {
      await message.channel.send({ content: DIVIDER_LINE_GIF }).catch(() => {});
    }

    await message.delete().catch(() => {});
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

    // لو الرسالة فاضية تماماً (بدون نص ولا مرفقات) نتجاهلها
    if (!rawText && message.attachments.size === 0) return;

    const displayName = message.member?.displayName || message.author.username;
    const avatar = message.author.displayAvatarURL({ extension: 'png', size: 256 });
    const unix = Math.floor(Date.now() / 1000);

    // الوقت بصيغة: 26/11/2026 14:03
    const footerDate = new Date().toLocaleString('en-GB', {
      timeZone: SUGGESTION_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).replace(',', '');

    // نص الاقتراح داخل بلوك كود (مع تنظيفه وقص الطويل)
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

    // الصورة المرفقة تظهر على اليمين (مصغرة)، وإلا نعرض صورة الشخص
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

    // نرسل الاقتراح أول (يعيد رفع الصورة)، وبعدها نحذف رسالة الشخص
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
