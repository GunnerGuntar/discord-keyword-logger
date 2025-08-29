// CommonJS keyword logger (messages only) with robust keyword loading + fallback.
// Requires: Message Content Intent ON in Dev Portal. Scopes: bot, applications.commands

require('dotenv').config();
const fs = require('fs-extra');
const {
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  Partials
} = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN;
const TIMEZONE = process.env.TIMEZONE || undefined;
const LOG_CHANNEL_NAME = process.env.LOG_CHANNEL_NAME || 'mod-logs';
const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID || ''; // optional channel ID override
const KEYWORDS_PATH = './keywords.json';

if (!TOKEN) {
  console.error('❌ DISCORD_TOKEN missing. Put it in .env and run from the project folder.');
  process.exit(1);
}

// ---- time helpers ----
const toISO = (d = new Date()) => d.toISOString();
function toHuman(d = new Date()) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'medium',
      timeZone: TIMEZONE
    }).format(d);
  } catch { return d.toLocaleString(); }
}

// ---- log channel ----
async function getLogChannel(guild) {
  if (!guild) return null;

  if (LOG_CHANNEL_ID) {
    const ch = guild.channels.cache.get(LOG_CHANNEL_ID);
    if (ch && ch.isTextBased()) return ch;
    console.warn(`⚠️ LOG_CHANNEL_ID ${LOG_CHANNEL_ID} not found or not text-based in ${guild?.name}`);
  }

  const byName = guild.channels.cache.find(
    c => c.type === ChannelType.GuildText && c.name === LOG_CHANNEL_NAME
  );
  if (byName) return byName;

  try {
    const created = await guild.channels.create({
      name: LOG_CHANNEL_NAME,
      type: ChannelType.GuildText,
      topic: 'Automated moderation keyword logs'
    });
    console.log(`🆕 Created #${LOG_CHANNEL_NAME} in ${guild.name}`);
    return created;
  } catch (e) {
    console.warn(`⚠️ Could not create #${LOG_CHANNEL_NAME} in ${guild?.name}: ${e.message}`);
    return null;
  }
}

function buildEmbed({ title, description, color = 0x5865F2, when, fields = [] }) {
  const e = new EmbedBuilder()
    .setTitle(title)
    .setDescription(description || null)
    .setColor(color)
    .setTimestamp(when);
  if (fields.length) e.addFields(fields);
  return e;
}

// ---- fallback keywords if keywords.json missing/invalid/empty ----
const DEFAULT_KEYWORDS = [
  "\\b(i['’\\s]*m|im|i am)\\s+leaving\\b",
  "\\bleaving\\s+(the\\s+)?(server|guild)\\b",
  "\\bi['’\\s]*m\\s+(dipping|out(?:ta)?|quitting)\\b",
  "\\b(deleting|closing)\\s+my\\s+account\\b",
  "\\b(goodbye|bye)\\s+everyone\\b",

  "\\b(do\\s*not\\s*disturb|dnd)\\b",
  "\\b(away|afk)\\b",
  "\\bbrb\\b",
  "\\bbe\\s*right\\s*back\\b",
  "\\bback\\s*soon\\b",
  "\\bstep\\s*out\\b",
  "\\bheaded\\s*out\\b",
  "\\bleave\\s+early\\b",
  "\\blogging\\s*off\\b",
  "\\bsigning\\s*off\\b",
  "\\bpeace\\s*out\\b",
  "\\bsee\\s+ya\\b",
  "\\bgood\\s*night\\b",
  "\\b(gtg|g2g)\\b",

  "\\bschool\\b",
  "\\bclass(es)?\\b",
  "\\bparent[-\\s]?teacher\\b",
  "\\bpick(?:ing)?\\s*up\\b",
  "\\bdrop[-\\s]?off\\b",
  "day\\s*care|daycare",
  "\\bbabysitter\\b",
  "\\bsitter\\b",
  "\\bchild\\s*care\\b",
  "\\bkids?\\b",
  "\\bkiddos?\\b",

  "\\bappointment\\b",
  "\\b(dr|doctor|dentist|ortho|optometrist)\\b",
  "\\btherapy\\b",
  "\\bcounsel(?:or|ling)\\b",
  "\\bcall\\s+in\\s+sick\\b",
  "\\btaking\\s+(the\\s+)?day\\s+off\\b",
  "\\bnot\\s+coming\\s+in\\b",
  "\\bcan'?t\\s+make\\s+it\\b",

  "\\bsick\\b",
  "\\bflu\\b",
  "\\bfever\\b",
  "\\bmigraine\\b",
  "\\bfood\\s*poison(?:ing)?\\b",
  "\\bnausea\\b",
  "\\bvomit(?:ing)?\\b",

  "\\b(er|emergency\\s*room)\\b",
  "\\bemergenc(?:y|ies)\\b",
  "\\bhospital\\b",
  "\\burgent\\s*care\\b",
  "\\bfamily\\s+(emergency|issue|matter|stuff)\\b",
  "\\bfuneral\\b",
  "\\bmemorial\\b",
  "\\bbereavement\\b",
  "\\bdeath\\s+in\\s+(the\\s+)?family\\b",

  "\\bflat\\s*tire\\b",
  "\\bdead\\s*battery\\b",
  "\\bbattery\\s*died\\b",
  "\\btow(?:ed|ing)?\\b",
  "\\b(accident|fender\\s*bender)\\b",
  "\\bcar\\s*trouble\\b",
  "\\bengine\\s*light\\b",
  "\\boverheat(?:ing)?\\b",
  "\\btraffic\\b",
  "\\broad\\s*closure\\b",

  "\\bbad\\s*weather\\b",
  "weather\\s*(delay|issue|closure)",
  "\\bsnow\\b",
  "\\bice\\b",
  "\\bstorm\\b",

  "power\\s*out(age)?",
  "\\bno\\s*power\\b",
  "internet\\s*(is\\s*)?(down|out)",
  "wifi\\s*(is\\s*)?(down|out)",
  "router\\s*(dead|down)",

  "\\bmove|moving\\b",
  "\\blandlord\\b",
  "home\\s*(repair|emergency|inspection)",
  "\\bplumber\\b",
  "\\belectrician\\b",
  "\\bhvac\\b",
  "(burst|broken)\\s*pipe",

  "pet\\b.*\\b(vet|sick)",
  "(dog|cat)\\b.*\\b(vet|sick)",

  "\\bcourt\\b",
  "jury\\s*duty",
  "\\bDMV\\b",
  "license\\s*renewal"
];

// ---- load & compile keywords ----
async function loadKeywordStrings() {
  try {
    if (!(await fs.pathExists(KEYWORDS_PATH))) {
      console.warn(`ℹ️ ${KEYWORDS_PATH} not found — creating an empty one.`);
      await fs.writeJson(KEYWORDS_PATH, [], { spaces: 2 });
      return [];
    }
    const arr = await fs.readJson(KEYWORDS_PATH);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    console.error('⚠️ Failed to read keywords.json:', e.message);
    return [];
  }
}

function compileKeywords(rxStrings) {
  const compiled = [];
  for (const s of rxStrings) {
    try { compiled.push(new RegExp(s, 'i')); }
    catch (e) { console.warn('⚠️ Invalid regex skipped:', s, e.message); }
  }
  return compiled;
}

let KEYWORDS = []; // will be filled during bootstrap

// ---- bot ----
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel]
});

client.once('ready', () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  console.log('Guilds:', client.guilds.cache.map(g => `${g.name} (${g.id})`).join(', ') || '(none)');
});

client.on('messageCreate', async (message) => {
  try {
    if (!message.guild || message.author.bot) return;

    const text = message.content ?? '';
    const hit = KEYWORDS.find(rx => rx.test(text));
    if (!hit) return;

    const log = await getLogChannel(message.guild);
    if (!log) {
      console.warn(`⚠️ No log channel in ${message.guild.name} (check perms or channel name/ID).`);
      return;
    }

    const when = message.createdAt;
    const embed = buildEmbed({
      title: '🔎 Keyword Match',
      description: 'A watched phrase was detected.',
      when,
      fields: [
        { name: 'Keyword (regex)', value: String(hit), inline: false },
        { name: 'When', value: `${toHuman(when)} \`(${toISO(when)})\``, inline: false },
        { name: 'User', value: `${message.author} (\`${message.author.id}\`)`, inline: false },
        { name: 'Channel', value: `${message.channel}`, inline: true },
        { name: 'Jump', value: message.url, inline: true },
        { name: 'Excerpt', value: text.slice(0, 1024) || '(no text)' }
      ]
    });

    await log.send({ embeds: [embed] });
    
  } catch (err) {
    console.error('Error in messageCreate:', err);
  }
});

// ---- bootstrap (no top-level await) ----
async function bootstrap() {
  const keywordStrings = await loadKeywordStrings();
  KEYWORDS = compileKeywords(keywordStrings);

  if (KEYWORDS.length === 0) {
    console.warn('ℹ️ No valid keywords loaded; using built-in defaults.');
    KEYWORDS = compileKeywords(DEFAULT_KEYWORDS);
  }
  console.log(`✅ Loaded ${KEYWORDS.length} keywords.`);

  await client.login(TOKEN);
}

bootstrap().catch(err => {
  console.error('❌ Fatal during startup:', err);
  process.exit(1);
});
