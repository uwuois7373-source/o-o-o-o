import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { logger } from './logger.js';

// ==========================================
// إعدادات نظام الفيدباك
// ==========================================

// روم نشر الفيدباك (اختياري). لو تركته كذا، ينزل الفيدباك في نفس الروم اللي فيه اللوحة
const FEEDBACK_CHANNEL_ID = '1391737804781916160';

// الرول الوحيد اللي يقدر يرد على الفيدباك أو يحذفه
const STAFF_ROLE_ID = '1414751141706731691';

// كل كم دقيقة يقدر الشخص يرسل فيدباك جديد
const COOLDOWN_MS = 10 * 60 * 1000;

const FEEDBACK_TIMEZONE = 'Asia/Riyadh';
const MOD = '<:moderator:1519524179396005908>';
const LINE = '────────────────────────';
const FILE = path.join(process.cwd(), 'data', 'feedback.json');

const cooldowns = new Map(); // userId -> وقت آخر فيدباك

// ==========================================
// التخزين
// ==========================================
function load() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return data?.entries ? data : { entries: {} };
  } catch {
    return { entries: {} };
  }
}

function save(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data));
}

// ==========================================
// دوال مساعدة
// ==========================================
const stars = r => '⭐'.repeat(r) + '☆'.repeat(5 - r);

function ratingColor(r) {
  if (r <= 2) return 0xed4245; // أحمر
  if (r === 3) return 0xfee75c; // أصفر
  return 0x57f287;              // أخضر
}

function nowText() {
  return new Date().toLocaleString('en-GB', {
    timeZone: FEEDBACK_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).replace(',', '');
}

function isStaff(interaction) {
  const roles = interaction.member?.roles;
  if (!roles) return false;
  if (roles.cache) return roles.cache.has(STAFF_ROLE_ID);
  return Array.isArray(roles) && roles.includes(STAFF_ROLE_ID);
}

function cooldownLeft(userId) {
  const last = cooldowns.get(userId);
  if (!last) return 0;
  return Math.max(0, COOLDOWN_MS - (Date.now() - last));
}

function minutesText(ms) {
  const m = Math.ceil(ms / 60000);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

async function getFeedbackChannel(interaction) {
  if (/^\d+$/.test(FEEDBACK_CHANNEL_ID)) {
    const ch = await interaction.client.channels.fetch(FEEDBACK_CHANNEL_ID).catch(() => null);
    if (ch?.isTextBased()) return ch;
  }
  return interaction.channel;
}

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral };
}

// ==========================================
// الأوامر (يستدعيها messageCreate)
// ==========================================

// فيدباك  →  ينشر لوحة الفيدباك (فيها زر)
export async function sendFeedbackPanel(message) {
  const embed = new EmbedBuilder()
    .setColor(Math.floor(Math.random() * 0xffffff))
    .setTitle(`${MOD} **Feedback Center**`)
    .setDescription(
      `**We value your opinion!**\n` +
      `Click the button below, choose your rating, and tell us what you think.\n\n` +
      `${LINE}\n` +
      `⭐ **Rate us from 1 to 5**\n` +
      `💬 **Write your feedback**\n` +
      `🕶️ **You can stay anonymous**\n` +
      `${LINE}`,
    );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('fb_open')
      .setLabel('Send Feedback')
      .setEmoji('⭐')
      .setStyle(ButtonStyle.Primary),
  );

  await message.channel.send({ embeds: [embed], components: [row] });
  await message.delete().catch(() => {});
  return true;
}

// تقييمات  →  إحصائيات كاملة
export async function sendFeedbackStats(message) {
  const entries = Object.values(load().entries);
  const total = entries.length;

  if (total === 0) {
    await message.channel.send({
      content: `${MOD} **No feedback has been submitted yet.**`,
    });
    return true;
  }

  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  for (const e of entries) {
    dist[e.rating]++;
    sum += e.rating;
  }
  const avg = sum / total;

  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const lastWeek = entries.filter(e => e.createdAt >= weekAgo).length;
  const replied = entries.filter(e => e.reply).length;

  const bar = n => {
    const filled = Math.round((n / total) * 14);
    return '█'.repeat(filled) + '░'.repeat(14 - filled);
  };

  const lines = [5, 4, 3, 2, 1].map(r => {
    const pct = Math.round((dist[r] / total) * 100);
    return `**${r}⭐** ${bar(dist[r])} **${dist[r]}** (${pct}%)`;
  });

  const embed = new EmbedBuilder()
    .setColor(ratingColor(Math.round(avg)))
    .setTitle(`${MOD} **Feedback Statistics**`)
    .setDescription(`${lines.join('\n')}\n\n${LINE}`)
    .addFields(
      { name: '**Average**', value: `**${avg.toFixed(2)} / 5**\n${stars(Math.round(avg))}`, inline: true },
      { name: '**Total**', value: `**${total}**`, inline: true },
      { name: '**Last 7 days**', value: `**${lastWeek}**`, inline: true },
      { name: '**Replied**', value: `**${replied} / ${total}**`, inline: true },
    )
    .setFooter({ text: `Updated • ${nowText()}` });

  await message.channel.send({ embeds: [embed] });
  return true;
}

// ==========================================
// التفاعلات (أزرار + نماذج)
// ==========================================
export function isFeedbackInteraction(interaction) {
  if (interaction.isButton()) {
    const id = interaction.customId;
    return id === 'fb_open' || id === 'fb_reply' || id === 'fb_delete' || id.startsWith('fb_rate:');
  }
  if (interaction.isModalSubmit()) {
    const id = interaction.customId;
    return id.startsWith('fb_modal:') || id.startsWith('fb_replymodal:');
  }
  return false;
}

export async function handleFeedbackInteraction(interaction) {
  try {
    const id = interaction.customId;

    if (interaction.isButton()) {
      if (id === 'fb_open') return await openFeedback(interaction);
      if (id.startsWith('fb_rate:')) return await askComment(interaction);
      if (id === 'fb_reply') return await openReply(interaction);
      if (id === 'fb_delete') return await deleteFeedback(interaction);
    } else if (interaction.isModalSubmit()) {
      if (id.startsWith('fb_modal:')) return await submitFeedback(interaction);
      if (id.startsWith('fb_replymodal:')) return await submitReply(interaction);
    }
  } catch (error) {
    logger.error('Error handling feedback interaction:', error);
    const payload = ephemeral('⚠️ **Something went wrong, please try again.**');
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload).catch(() => {});
    } else {
      await interaction.reply(payload).catch(() => {});
    }
  }
}

// الخطوة 1: ضغط زر Send Feedback → اختيار التقييم
async function openFeedback(interaction) {
  const left = cooldownLeft(interaction.user.id);
  if (left > 0) {
    return interaction.reply(ephemeral(`⏳ **Please wait ${minutesText(left)} before sending another feedback.**`));
  }

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${MOD} **How would you rate us?**`)
    .setDescription(`**Choose a rating from 1 to 5 stars.**`);

  const styles = [
    ButtonStyle.Danger,
    ButtonStyle.Danger,
    ButtonStyle.Secondary,
    ButtonStyle.Success,
    ButtonStyle.Success,
  ];

  const row = new ActionRowBuilder().addComponents(
    [1, 2, 3, 4, 5].map(n =>
      new ButtonBuilder()
        .setCustomId(`fb_rate:${n}`)
        .setLabel(String(n))
        .setEmoji('⭐')
        .setStyle(styles[n - 1]),
    ),
  );

  return interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
}

// الخطوة 2: اختيار تقييم → يفتح نموذج الكتابة
async function askComment(interaction) {
  const rating = parseInt(interaction.customId.split(':')[1], 10);
  if (!(rating >= 1 && rating <= 5)) return;

  const modal = new ModalBuilder()
    .setCustomId(`fb_modal:${rating}`)
    .setTitle(`Feedback • ${rating}/5`)
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('topic')
          .setLabel('Topic (optional)')
          .setPlaceholder('Example: Mods, Support, Prices...')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(40),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('comment')
          .setLabel('Your feedback')
          .setPlaceholder('Tell us what you think...')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMinLength(5)
          .setMaxLength(900),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('anonymous')
          .setLabel('Anonymous? (yes / no)')
          .setPlaceholder('no')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(5),
      ),
    );

  return interaction.showModal(modal);
}

// الخطوة 3: إرسال النموذج → ينشر الفيدباك
async function submitFeedback(interaction) {
  const rating = parseInt(interaction.customId.split(':')[1], 10);
  if (!(rating >= 1 && rating <= 5)) return;

  const left = cooldownLeft(interaction.user.id);
  if (left > 0) {
    return interaction.reply(ephemeral(`⏳ **Please wait ${minutesText(left)} before sending another feedback.**`));
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const comment = interaction.fields.getTextInputValue('comment').trim().replace(/`/g, 'ˋ');
  const topic = (interaction.fields.getTextInputValue('topic') || '').trim();
  const anonRaw = (interaction.fields.getTextInputValue('anonymous') || '').trim().toLowerCase();
  const anonymous = ['yes', 'y', 'نعم', 'ايوه', 'أيوه', 'ايوا'].includes(anonRaw);

  const displayName = interaction.member?.displayName || interaction.user.username;
  const avatar = interaction.user.displayAvatarURL({ extension: 'png', size: 256 });

  const embed = new EmbedBuilder()
    .setColor(ratingColor(rating))
    .setTitle(`${MOD} **New Feedback!**`)
    .addFields(
      { name: '**Rating**', value: `${stars(rating)}\n**${rating}/5**`, inline: true },
      { name: '**User**', value: anonymous ? '**Anonymous**' : `**<@${interaction.user.id}>**`, inline: true },
    );

  if (topic) embed.addFields({ name: '**Topic**', value: `**${topic.replace(/\*/g, '')}**`, inline: true });

  embed.addFields({ name: '**Feedback**', value: `\`\`\`\n${comment}\n\`\`\`` });
  embed.setFooter({
    text: `Feedback by : ${anonymous ? 'Anonymous' : displayName} • ${nowText()}`,
    ...(anonymous ? {} : { iconURL: avatar }),
  });
  if (!anonymous) embed.setThumbnail(avatar);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('fb_reply')
      .setLabel('Reply')
      .setEmoji('💬')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('fb_delete')
      .setLabel('Delete')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Danger),
  );

  const channel = await getFeedbackChannel(interaction);
  const sent = await channel.send({ embeds: [embed], components: [row] });

  const data = load();
  data.entries[sent.id] = {
    userId: interaction.user.id,
    rating,
    topic,
    comment,
    anonymous,
    createdAt: Date.now(),
    reply: null,
  };
  save(data);

  cooldowns.set(interaction.user.id, Date.now());

  return interaction.editReply({
    content: `${MOD} **Thank you! Your feedback has been sent.**`,
  });
}

// رد الإدارة: يفتح نموذج
async function openReply(interaction) {
  if (!isStaff(interaction)) {
    return interaction.reply(ephemeral('⛔ **Only staff can reply to feedback.**'));
  }

  const modal = new ModalBuilder()
    .setCustomId(`fb_replymodal:${interaction.message.id}`)
    .setTitle('Reply to feedback')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('reply')
          .setLabel('Your reply')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMinLength(2)
          .setMaxLength(900),
      ),
    );

  return interaction.showModal(modal);
}

// إرسال الرد: يضيفه للفيدباك ويرسله للشخص خاص
async function submitReply(interaction) {
  if (!isStaff(interaction)) {
    return interaction.reply(ephemeral('⛔ **Only staff can reply to feedback.**'));
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const messageId = interaction.customId.split(':')[1];
  const text = interaction.fields.getTextInputValue('reply').trim();

  const msg = await interaction.channel.messages.fetch(messageId).catch(() => null);
  if (!msg || !msg.embeds[0]) {
    return interaction.editReply({ content: '⚠️ **Could not find the feedback message.**' });
  }

  const embed = EmbedBuilder.from(msg.embeds[0]);
  const fields = (embed.data.fields || []).filter(f => f.name !== '**Staff Reply**');
  fields.push({
    name: '**Staff Reply**',
    value: `${text.slice(0, 900)}\n\n— <@${interaction.user.id}>`,
  });
  embed.setFields(fields);

  await msg.edit({ embeds: [embed] });

  const data = load();
  const entry = data.entries[messageId];
  if (entry) {
    entry.reply = { by: interaction.user.id, text, at: Date.now() };
    save(data);

    // نرسل الرد للشخص خاص (لو الخاص مغلق نتجاهل)
    const user = await interaction.client.users.fetch(entry.userId).catch(() => null);
    if (user) {
      const dm = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${MOD} **Your feedback received a reply!**`)
        .addFields(
          { name: '**Your feedback**', value: `\`\`\`\n${entry.comment.slice(0, 900)}\n\`\`\`` },
          { name: '**Staff Reply**', value: text.slice(0, 1000) },
        )
        .setFooter({ text: interaction.guild?.name || 'Feedback' });
      await user.send({ embeds: [dm] }).catch(() => {});
    }
  }

  return interaction.editReply({ content: `${MOD} **Your reply has been added.**` });
}

// حذف فيدباك (للإدارة فقط)
async function deleteFeedback(interaction) {
  if (!isStaff(interaction)) {
    return interaction.reply(ephemeral('⛔ **Only staff can delete feedback.**'));
  }

  const messageId = interaction.message.id;
  await interaction.reply(ephemeral(`${MOD} **Feedback deleted.**`));

  const data = load();
  delete data.entries[messageId];
  save(data);

  await interaction.message.delete().catch(() => {});
}
