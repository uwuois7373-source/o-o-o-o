import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

const OFFER_ROLE_ID = '1436475409267949678';
const DIVIDER_LINE_GIF =
  'https://cdn.discordapp.com/attachments/1391737614926614588/1555914383253708850/standard-1.gif?backend=b2&ex=6ac2ea70&is=6ac198f0&hm=15533f388cc6ffddc683615e6f416376bd0bd16b83a7ec36e905c0037bc320d7&';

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

export async function handleOffer(message) {
  try {
    const offerText = message.content?.trim() || '—';
    const randomColor = getRandomOfferColor();

    const embed = new EmbedBuilder()
      .setColor(randomColor)
      .setDescription(`<@&${OFFER_ROLE_ID}>\n\n${offerText}`);

    const orderUrl =
      process.env.OFFER_ORDER_URL || 'https://discord.com/channels/' + message.guild.id;

    const orderRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Order Now')
        .setStyle(ButtonStyle.Link)
        .setURL(orderUrl)
    );

    const actionRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`offer_info:${message.author.id}`)
        .setLabel('Offer Information')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`offer_delete:${message.author.id}`)
        .setLabel('Delete Offer')
        .setStyle(ButtonStyle.Danger)
    );

    await message.channel.send({
      content: null, // بدون أي منشن نصي فوق الإيمبد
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
    console.error('Error in handleOffer:', error);
  }
}
