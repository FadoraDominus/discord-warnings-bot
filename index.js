const { Client, GatewayIntentBits, EmbedBuilder, SlashCommandBuilder, REST, Routes, PermissionsBitField } = require('discord.js');
const dotenv = require('dotenv');
const Database = require('better-sqlite3');

dotenv.config();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMessages
  ]
});

// ==================== DATABASE ====================
const db = new Database('./warnings.db');
db.exec(`
  CREATE TABLE IF NOT EXISTS warnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    user_id TEXT,
    mod_tag TEXT,
    reason TEXT,
    date TEXT
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS config (
    guild_id TEXT PRIMARY KEY,
    log_channel_id TEXT,
    mute_duration INTEGER DEFAULT 30
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS tempbans (
    guild_id TEXT,
    user_id TEXT,
    unban_time TEXT,
    PRIMARY KEY (guild_id, user_id)
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS reactionroles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    message_id TEXT,
    emoji TEXT,
    role_id TEXT
  )
`);

// ==================== HELPERS ====================
function getLogChannel(guildId) { return db.prepare('SELECT log_channel_id FROM config WHERE guild_id = ?').get(guildId)?.log_channel_id; }
function getMuteDuration(guildId) { return db.prepare('SELECT mute_duration FROM config WHERE guild_id = ?').get(guildId)?.mute_duration || 30; }
function setConfig(guildId, logChannelId, muteDuration) {
  db.prepare('INSERT OR REPLACE INTO config (guild_id, log_channel_id, mute_duration) VALUES (?, ?, ?)').run(guildId, logChannelId, muteDuration);
}
function addWarning(guildId, userId, modTag, reason, date) {
  db.prepare('INSERT INTO warnings (guild_id, user_id, mod_tag, reason, date) VALUES (?, ?, ?, ?, ?)').run(guildId, userId, modTag, reason, date);
}
function getWarnings(guildId, userId) {
  return db.prepare('SELECT * FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY id DESC').all(guildId, userId);
}
function clearWarnings(guildId, userId) {
  db.prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
}

// Auto unban checker
setInterval(async () => {
  const now = Date.now();
  const expired = db.prepare('SELECT * FROM tempbans WHERE unban_time < ?').all(now);
  for (const ban of expired) {
    try {
      const guild = client.guilds.cache.get(ban.guild_id);
      if (guild) await guild.bans.remove(ban.user_id);
      db.prepare('DELETE FROM tempbans WHERE guild_id = ? AND user_id = ?').run(ban.guild_id, ban.user_id);
    } catch {}
  }
}, 30000);

// ==================== READY ====================
client.once('ready', async () => {
  console.log(`${client.user.tag} is online!`);

  const commands = [
    new SlashCommandBuilder().setName('setup').setDescription('Set logs channel + mute duration')
      .addChannelOption(o => o.setName('channel').setDescription('Warning logs channel').setRequired(true))
      .addIntegerOption(o => o.setName('mute_minutes').setDescription('Mute duration in minutes').setRequired(true).setMinValue(1)),

    new SlashCommandBuilder().setName('warn').setDescription('Issue a warning')
      .addUserOption(o => o.setName('member').setDescription('The member').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false)),

    new SlashCommandBuilder().setName('warnings').setDescription('View warnings for a member')
      .addUserOption(o => o.setName('member').setDescription('The member').setRequired(true)),

    new SlashCommandBuilder().setName('clearwarnings').setDescription('Clear all warnings for a member')
      .addUserOption(o => o.setName('member').setDescription('The member').setRequired(true)),

    new SlashCommandBuilder().setName('kick').setDescription('Kick a member')
      .addUserOption(o => o.setName('member').setDescription('The member').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false)),

    new SlashCommandBuilder().setName('ban').setDescription('Ban a member (permanent)')
      .addUserOption(o => o.setName('member').setDescription('The member').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false))
      .addIntegerOption(o => o.setName('delete_days').setDescription('Delete messages from last X days (0-7)').setMinValue(0).setMaxValue(7).setRequired(false)),

    new SlashCommandBuilder().setName('tempban').setDescription('Temporarily ban a member')
      .addUserOption(o => o.setName('member').setDescription('The member').setRequired(true))
      .addIntegerOption(o => o.setName('minutes').setDescription('Ban duration in minutes').setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false))
      .addIntegerOption(o => o.setName('delete_days').setDescription('Delete messages from last X days (0-7)').setMinValue(0).setMaxValue(7).setRequired(false)),

    new SlashCommandBuilder().setName('reactionrole').setDescription('Add reaction role')
      .addStringOption(o => o.setName('message_id').setDescription('Message ID').setRequired(true))
      .addStringOption(o => o.setName('emoji').setDescription('Emoji').setRequired(true))
      .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true)),

    // === FUN COMMANDS ===
    new SlashCommandBuilder().setName('hug').setDescription('Hug someone').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),
    new SlashCommandBuilder().setName('pat').setDescription('Pat someone').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),
    new SlashCommandBuilder().setName('kiss').setDescription('Kiss someone').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),
    new SlashCommandBuilder().setName('slap').setDescription('Slap someone').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),
    new SlashCommandBuilder().setName('coinflip').setDescription('Flip a coin'),
    new SlashCommandBuilder().setName('roll').setDescription('Roll dice').addIntegerOption(o => o.setName('sides').setDescription('Sides').setRequired(false).setMinValue(2)),

    // === MODERATION COMMANDS ===
    new SlashCommandBuilder().setName('purge').setDescription('Delete messages').addIntegerOption(o => o.setName('amount').setDescription('1-100').setRequired(true).setMinValue(1).setMaxValue(100)),
    new SlashCommandBuilder().setName('slowmode').setDescription('Set slowmode').addIntegerOption(o => o.setName('seconds').setDescription('0 = off').setRequired(true).setMinValue(0)),
    new SlashCommandBuilder().setName('lock').setDescription('Lock current channel'),
    new SlashCommandBuilder().setName('unlock').setDescription('Unlock current channel'),

    // === ANNOUNCEMENT ===
    new SlashCommandBuilder().setName('announce').setDescription('Make announcement with optional image')
      .addChannelOption(o => o.setName('channel').setDescription('Channel').setRequired(true))
      .addStringOption(o => o.setName('title').setDescription('Title').setRequired(true))
      .addStringOption(o => o.setName('message').setDescription('Message').setRequired(true))
      .addAttachmentOption(o => o.setName('image').setDescription('Photo').setRequired(false))
  ];

  const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
  await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
  console.log('✅ All commands registered!');
});

// ==================== MAIN COMMAND HANDLER ====================
client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const guildId = interaction.guild.id;
  const isModCommand = ['setup','warn','warnings','clearwarnings','kick','ban','tempban','purge','slowmode','lock','unlock','announce'].includes(interaction.commandName);

  if (isModCommand && !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
    return interaction.reply({ content: '❌ You need **Manage Server** permission.', ephemeral: true });
  }

  if (isModCommand && interaction.commandName !== 'setup' && !getLogChannel(guildId)) {
    return interaction.reply({ content: '❌ Please run `/setup` first!', ephemeral: true });
  }

  try {
    const logChannel = interaction.guild.channels.cache.get(getLogChannel(guildId));

    // === MOD COMMANDS ===
    if (interaction.commandName === 'setup') {
      await interaction.deferReply();
      const channel = interaction.options.getChannel('channel');
      const muteMin = interaction.options.getInteger('mute_minutes');
      if (!channel || channel.type !== 0) return interaction.editReply('❌ Please select a text channel.');
      setConfig(guildId, channel.id, muteMin);
      await interaction.editReply(`✅ Setup complete!\nLogs: ${channel}\nMute: ${muteMin} minutes`);
    }

    if (interaction.commandName === 'warn') {
      await interaction.deferReply();
      const member = interaction.options.getMember('member');
      if (!member) return interaction.editReply({ content: '❌ Member not found.', ephemeral: true });
      const reason = interaction.options.getString('reason') || 'No reason provided';
      addWarning(guildId, member.id, interaction.user.tag, reason, new Date().toLocaleDateString());
      const total = getWarnings(guildId, member.id).length;
      const embed = new EmbedBuilder().setColor(total >= 3 ? 'Red' : 'Orange').setTitle('⚠️ Warning Issued').setDescription(`**${member.user.tag}** (${total} total)`).addFields({ name: 'Reason', value: reason }, { name: 'Moderator', value: interaction.user.tag }).setTimestamp();
      if (total >= 3) {
        const muteDuration = getMuteDuration(guildId);
        try { await member.timeout(muteDuration * 60 * 1000); embed.addFields({ name: '🔇 Mute', value: `${muteDuration} minutes` }); } catch {}
      }
      await interaction.editReply({ embeds: [embed] });
      if (logChannel) logChannel.send({ embeds: [embed] });
    }

    if (interaction.commandName === 'warnings') {
      await interaction.deferReply({ ephemeral: true });
      const member = interaction.options.getMember('member');
      if (!member) return interaction.editReply({ content: '❌ Member not found.', ephemeral: true });
      const warnings = getWarnings(guildId, member.id);
      if (warnings.length === 0) return interaction.editReply(`✅ **${member.user.tag}** has no warnings.`);
      const embed = new EmbedBuilder().setColor('Orange').setTitle(`Warnings for ${member.user.tag} (${warnings.length})`);
      warnings.slice(0, 10).forEach((w, i) => embed.addFields({ name: `Case #${i+1}`, value: `**Reason:** ${w.reason}\n**Mod:** ${w.mod_tag}\n**Date:** ${w.date}` }));
      await interaction.editReply({ embeds: [embed] });
    }

    if (interaction.commandName === 'clearwarnings') {
      await interaction.deferReply();
      const member = interaction.options.getMember('member');
      if (!member) return interaction.editReply({ content: '❌ Member not found.', ephemeral: true });
      clearWarnings(guildId, member.id);
      await interaction.editReply(`🗑️ Cleared warnings for **${member.user.tag}**`);
    }

    if (interaction.commandName === 'kick') {
      await interaction.deferReply();
      const member = interaction.options.getMember('member');
      const reason = interaction.options.getString('reason') || 'No reason';
      if (!member) return interaction.editReply({ content: '❌ Member not found.', ephemeral: true });
      await member.kick(reason);
      const embed = new EmbedBuilder().setColor('Red').setTitle('👢 Kicked').setDescription(`**${member.user.tag}**`).addFields({ name: 'Reason', value: reason }, { name: 'Moderator', value: interaction.user.tag });
      await interaction.editReply({ embeds: [embed] });
      if (logChannel) logChannel.send({ embeds: [embed] });
    }

    if (interaction.commandName === 'ban') {
      await interaction.deferReply();
      const member = interaction.options.getMember('member');
      const reason = interaction.options.getString('reason') || 'No reason';
      const deleteDays = interaction.options.getInteger('delete_days') ?? 7;
      if (!member) return interaction.editReply({ content: '❌ Member not found.', ephemeral: true });
      await interaction.guild.bans.create(member.id, { reason, deleteMessageSeconds: deleteDays * 86400 });
      const embed = new EmbedBuilder().setColor('Red').setTitle('⛔ Banned (Permanent)').setDescription(`**${member.user.tag}**`).addFields({ name: 'Reason', value: reason }, { name: 'Moderator', value: interaction.user.tag }, { name: '🗑️ Messages Deleted', value: `Last ${deleteDays} days` });
      await interaction.editReply({ embeds: [embed] });
      if (logChannel) logChannel.send({ embeds: [embed] });
    }

    if (interaction.commandName === 'tempban') {
      await interaction.deferReply();
      const member = interaction.options.getMember('member');
      const minutes = interaction.options.getInteger('minutes');
      const reason = interaction.options.getString('reason') || 'No reason';
      const deleteDays = interaction.options.getInteger('delete_days') ?? 7;
      if (!member) return interaction.editReply({ content: '❌ Member not found.', ephemeral: true });
      const unbanTime = Date.now() + minutes * 60 * 1000;
      await interaction.guild.bans.create(member.id, { reason, deleteMessageSeconds: deleteDays * 86400 });
      db.prepare('INSERT OR REPLACE INTO tempbans (guild_id, user_id, unban_time) VALUES (?, ?, ?)').run(guildId, member.id, unbanTime);
      const embed = new EmbedBuilder().setColor('Red').setTitle(`⛔ Temp-Banned for ${minutes} minutes`).setDescription(`**${member.user.tag}**`).addFields({ name: 'Reason', value: reason }, { name: 'Moderator', value: interaction.user.tag }, { name: '🗑️ Messages Deleted', value: `Last ${deleteDays} days` });
      await interaction.editReply({ embeds: [embed] });
      if (logChannel) logChannel.send({ embeds: [embed] });
    }

    if (interaction.commandName === 'reactionrole') {
      await interaction.deferReply();
      const messageId = interaction.options.getString('message_id');
      const emoji = interaction.options.getString('emoji');
      const role = interaction.options.getRole('role');
      const message = await interaction.channel.messages.fetch(messageId);
      await message.react(emoji);
      db.prepare('INSERT INTO reactionroles (guild_id, message_id, emoji, role_id) VALUES (?, ?, ?, ?)').run(guildId, messageId, emoji, role.id);
      await interaction.editReply(`✅ Reaction role created! React with ${emoji} to get **${role.name}**`);
    }

    // === FUN COMMANDS ===
    if (interaction.commandName === 'hug') {
      const user = interaction.options.getUser('user');
      const embed = new EmbedBuilder().setColor('Pink').setDescription(`🤗 **${interaction.user}** hugged **${user}**!`);
      await interaction.reply({ embeds: [embed] });
    }
    if (interaction.commandName === 'pat') {
      const user = interaction.options.getUser('user');
      const embed = new EmbedBuilder().setColor('Pink').setDescription(`🖐️ **${interaction.user}** patted **${user}**!`);
      await interaction.reply({ embeds: [embed] });
    }
    if (interaction.commandName === 'kiss') {
      const user = interaction.options.getUser('user');
      const embed = new EmbedBuilder().setColor('Pink').setDescription(`💋 **${interaction.user}** kissed **${user}**!`);
      await interaction.reply({ embeds: [embed] });
    }
    if (interaction.commandName === 'slap') {
      const user = interaction.options.getUser('user');
      const embed = new EmbedBuilder().setColor('Red').setDescription(`👋 **${interaction.user}** slapped **${user}**!`);
      await interaction.reply({ embeds: [embed] });
    }
    if (interaction.commandName === 'coinflip') {
      const result = Math.random() < 0.5 ? 'Heads' : 'Tails';
      const embed = new EmbedBuilder().setColor('Gold').setTitle('🪙 Coin Flip').setDescription(`**${result}**`);
      await interaction.reply({ embeds: [embed] });
    }
    if (interaction.commandName === 'roll') {
      const sides = interaction.options.getInteger('sides') || 6;
      const result = Math.floor(Math.random() * sides) + 1;
      const embed = new EmbedBuilder().setColor('Gold').setTitle('🎲 Dice Roll').setDescription(`You rolled a **${result}**`);
      await interaction.reply({ embeds: [embed] });
    }

    // === MODERATION ===
    if (interaction.commandName === 'purge') {
      await interaction.deferReply({ ephemeral: true });
      const amount = interaction.options.getInteger('amount');
      const deleted = await interaction.channel.bulkDelete(amount, true);
      await interaction.editReply(`🧹 Deleted **${deleted.size}** messages.`);
    }
    if (interaction.commandName === 'slowmode') {
      await interaction.deferReply();
      const seconds = interaction.options.getInteger('seconds');
      await interaction.channel.setRateLimitPerUser(seconds);
      await interaction.editReply(`⏳ Slowmode set to **${seconds} seconds**.`);
    }
    if (interaction.commandName === 'lock') {
      await interaction.deferReply();
      await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: false });
      await interaction.editReply('🔒 Channel locked!');
    }
    if (interaction.commandName === 'unlock') {
      await interaction.deferReply();
      await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: true });
      await interaction.editReply('🔓 Channel unlocked!');
    }

    // === ANNOUNCEMENT ===
    if (interaction.commandName === 'announce') {
      await interaction.deferReply();
      const channel = interaction.options.getChannel('channel');
      const title = interaction.options.getString('title');
      const messageText = interaction.options.getString('message');
      const image = interaction.options.getAttachment('image');
      const embed = new EmbedBuilder().setTitle(title).setDescription(messageText).setColor('Blurple').setTimestamp();
      if (image) embed.setImage(image.url);
      await channel.send({ embeds: [embed] });
      await interaction.editReply(`✅ Announcement sent to ${channel}!`);
    }

  } catch (error) {
    console.error(error);
    const msg = { content: '❌ An error occurred.', ephemeral: true };
    if (!interaction.replied && !interaction.deferred) await interaction.reply(msg).catch(() => {});
    else if (interaction.deferred) await interaction.editReply(msg).catch(() => {});
  }
});

// ==================== REACTION ROLE EVENTS ====================
client.on('messageReactionAdd', async (reaction, user) => {
  if (user.bot) return;
  const row = db.prepare('SELECT * FROM reactionroles WHERE guild_id = ? AND message_id = ? AND emoji = ?')
    .get(reaction.message.guild.id, reaction.message.id, reaction.emoji.name || reaction.emoji.id);
  if (row) {
    const member = await reaction.message.guild.members.fetch(user.id);
    const role = reaction.message.guild.roles.cache.get(row.role_id);
    if (role) await member.roles.add(role).catch(() => {});
  }
});

client.on('messageReactionRemove', async (reaction, user) => {
  if (user.bot) return;
  const row = db.prepare('SELECT * FROM reactionroles WHERE guild_id = ? AND message_id = ? AND emoji = ?')
    .get(reaction.message.guild.id, reaction.message.id, reaction.emoji.name || reaction.emoji.id);
  if (row) {
    const member = await reaction.message.guild.members.fetch(user.id);
    const role = reaction.message.guild.roles.cache.get(row.role_id);
    if (role) await member.roles.remove(role).catch(() => {});
  }
});

client.login(process.env.TOKEN);
