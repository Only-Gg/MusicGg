const path = require('path');
// Load bot-local env first (contains Discord TOKEN), then root env (API keys, shared vars).
require('dotenv').config();
require('dotenv').config({ path: path.join(__dirname, '../../../.env') });
const fs = require('fs');
const {
    Client,
    GatewayIntentBits,
    PermissionFlagsBits,
    ChannelType,
    ActivityType,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder
} = require('discord.js');
const { 
    joinVoiceChannel, 
    createAudioPlayer, 
    createAudioResource, 
    AudioPlayerStatus,
    VoiceConnectionStatus,
    entersState
} = require('@discordjs/voice');
const ytdl = require('ytdl-core');
const SpotifyWebApi = require('spotify-web-api-node');
const { google } = require('googleapis');
const play = require('play-dl');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const SCHEMA_PATH = path.join(__dirname, 'dashboard-schema.json');
const DATA_PATH = path.join(__dirname, 'data.json');
const BOT_PID_PATH = path.join(__dirname, '.botcore.pid');
const BOT_LOCK_PATH = path.join(__dirname, '.botcore.lock');

const musicQueues = new Map();
const voiceConnections = new Map();
const audioPlayers = new Map();
const twentyFourSevenChannels = new Map();
let botConfig = {};
let guildSettings = new Map();

// Load dashboard configuration
function loadBotConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            botConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
        }
        
        // Load guild-specific settings
        if (botConfig.guilds) {
            Object.keys(botConfig.guilds).forEach(guildId => {
                guildSettings.set(guildId, botConfig.guilds[guildId]);
            });
        }
    } catch (error) {
        console.error('Error loading bot config:', error);
    }
}

// Get guild setting
function getGuildSetting(guildId, category, setting, defaultValue = null) {
    const settings = guildSettings.get(guildId);
    if (!settings || !settings.categories) return defaultValue;
    
    const cat = settings.categories.find(c => c.id === category);
    if (!cat || !cat.settings) return defaultValue;
    
    return cat.settings[setting]?.value ?? defaultValue;
}

// Spotify API setup
let spotifyApi;
function setupSpotifyAPI(guildId) {
    const clientId = getGuildSetting(guildId, 'spotify_integration', 'spotify_client_id') || process.env.SPOTIFY_CLIENT_ID;
    const clientSecret = getGuildSetting(guildId, 'spotify_integration', 'spotify_client_secret') || process.env.SPOTIFY_CLIENT_SECRET;
    
    if (clientId && clientSecret) {
        spotifyApi = new SpotifyWebApi({ clientId, clientSecret });
    }
}

// YouTube API setup
let youtube;
function setupYouTubeAPI(guildId) {
    const apiKey = getGuildSetting(guildId, 'youtube_integration', 'youtube_api_key') || process.env.GOOGLE_API_KEY;
    
    if (apiKey) {
        youtube = google.youtube({
            version: 'v3',
            auth: apiKey
        });
    }
}

// Load initial config
loadBotConfig();

const isPidAlive = (pid) => {
    if (!Number.isFinite(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (_) {
        return false;
    }
};

const readPidFile = (filePath) => {
    try {
        if (!fs.existsSync(filePath)) return null;
        const raw = String(fs.readFileSync(filePath, 'utf-8') || '').trim();
        const pid = Number.parseInt(raw, 10);
        return Number.isFinite(pid) && pid > 0 ? pid : null;
    } catch (_) {
        return null;
    }
};

const removeFileIfExists = (filePath) => {
    try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (_) {}
};

const acquireBotInstanceLock = () => {
    const writeOwnPid = () => {
        fs.writeFileSync(BOT_LOCK_PATH, String(process.pid), 'utf-8');
        fs.writeFileSync(BOT_PID_PATH, String(process.pid), 'utf-8');
    };
    try {
        const fd = fs.openSync(BOT_LOCK_PATH, 'wx');
        fs.writeFileSync(fd, String(process.pid), 'utf-8');
        fs.closeSync(fd);
        fs.writeFileSync(BOT_PID_PATH, String(process.pid), 'utf-8');
        return true;
    } catch (err) {
        if (!err || err.code !== 'EEXIST') return false;
        const existingPid = readPidFile(BOT_LOCK_PATH) || readPidFile(BOT_PID_PATH);
        if (existingPid && existingPid !== process.pid && isPidAlive(existingPid)) {
            console.log(`[MusicBot] Existing instance detected (pid ${existingPid}), exiting duplicate process.`);
            return false;
        }
        removeFileIfExists(BOT_LOCK_PATH);
        writeOwnPid();
        return true;
    }
};

const releaseBotInstanceLock = () => {
    const lockPid = readPidFile(BOT_LOCK_PATH);
    if (!lockPid || lockPid === process.pid) removeFileIfExists(BOT_LOCK_PATH);
    const pidFilePid = readPidFile(BOT_PID_PATH);
    if (!pidFilePid || pidFilePid === process.pid) removeFileIfExists(BOT_PID_PATH);
};

if (!acquireBotInstanceLock()) {
    process.exit(0);
}

process.on('exit', releaseBotInstanceLock);
process.on('SIGINT', () => { releaseBotInstanceLock(); process.exit(0); });
process.on('SIGTERM', () => { releaseBotInstanceLock(); process.exit(0); });
process.on('uncaughtException', (err) => {
    console.error('[MusicBot] uncaughtException:', err);
    releaseBotInstanceLock();
    process.exit(1);
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds, 
        GatewayIntentBits.GuildMembers, 
        GatewayIntentBits.GuildMessages, 
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates
    ]
});

// Music Queue Class
class MusicQueue {
    constructor(guildId) {
        this.guildId = guildId;
        this.songs = [];
        this.playing = false;
        this.paused = false;
        this.volume = 100;
        this.loop = false;
        this.nowPlaying = null;
    }

    addSong(song) {
        this.songs.push(song);
    }

    getNextSong() {
        if (this.loop && this.nowPlaying) {
            return this.nowPlaying;
        }
        return this.songs.shift();
    }

    clear() {
        this.songs = [];
        this.nowPlaying = null;
        this.playing = false;
    }
}

// Helper Functions
function createMusicEmbed(title, description, color = '#0099ff') {
    return new EmbedBuilder()
        .setTitle(title)
        .setDescription(description)
        .setColor(color)
        .setTimestamp();
}

async function searchYouTube(query) {
    try {
        const response = await youtube.search.list({
            part: 'snippet',
            q: query,
            maxResults: 1,
            type: 'video'
        });
        
        const video = response.data.items[0];
        if (video) {
            return {
                title: video.snippet.title,
                url: `https://www.youtube.com/watch?v=${video.id.videoId}`,
                thumbnail: video.snippet.thumbnails.default.url,
                duration: 'Unknown'
            };
        }
    } catch (error) {
        console.error('YouTube search error:', error);
    }
    return null;
}

async function searchSpotify(query) {
    try {
        // Get Spotify access token
        const tokenData = await spotifyApi.clientCredentialsGrant();
        spotifyApi.setAccessToken(tokenData.body.access_token);
        
        const searchResults = await spotifyApi.searchTracks(query, { limit: 1 });
        const track = searchResults.body.tracks.items[0];
        
        if (track) {
            // Search for the track on YouTube
            const youtubeResult = await searchYouTube(`${track.name} ${track.artists[0].name}`);
            return youtubeResult;
        }
    } catch (error) {
        console.error('Spotify search error:', error);
    }
    return null;
}

async function playSong(guildId, voiceChannel, song) {
    try {
        const stream = await play.stream(song.url);
        const resource = createAudioResource(stream.stream, { inputType: stream.type });
        
        const player = createAudioPlayer();
        const connection = voiceConnections.get(guildId);
        
        if (connection) {
            connection.subscribe(player);
            audioPlayers.set(guildId, player);
            
            player.play(resource);
            
            const queue = musicQueues.get(guildId);
            queue.playing = true;
            queue.nowPlaying = song;
            
            player.on(AudioPlayerStatus.Playing, () => {
                const channel = client.channels.cache.get(voiceChannel.id);
                if (channel) {
                    channel.send({
                        embeds: [createMusicEmbed(
                            'Now Playing',
                            `**${song.title}**\n${song.url}`,
                            '#00ff00'
                        )]
                    });
                }
            });
            
            player.on(AudioPlayerStatus.Idle, () => {
                const queue = musicQueues.get(guildId);
                if (queue && queue.songs.length > 0) {
                    const nextSong = queue.getNextSong();
                    if (nextSong) {
                        playSong(guildId, voiceChannel, nextSong);
                    } else {
                        queue.playing = false;
                        queue.nowPlaying = null;
                    }
                }
            });
        }
    } catch (error) {
        console.error('Error playing song:', error);
    }
}

// Discord Bot Events
client.on('ready', () => {
    console.log(`[MusicBot] Logged in as ${client.user.tag}!`);
    
    // Set status from config
    const defaultGuild = client.guilds.cache.first();
    if (defaultGuild) {
        const statusType = getGuildSetting(defaultGuild.id, 'music_core', 'bot_status_type', 'LISTENING');
        const statusText = getGuildSetting(defaultGuild.id, 'music_core', 'bot_status_text', 'Music Commands');
        
        const activityType = statusType.toUpperCase() === 'PLAYING' ? ActivityType.Playing :
                           statusType.toUpperCase() === 'WATCHING' ? ActivityType.Watching :
                           statusType.toUpperCase() === 'COMPETING' ? ActivityType.Competing :
                           ActivityType.Listening;
        
        client.user.setActivity(statusText, { type: activityType });
    }
    
    // Setup 24/7 voice channels
    setup247Channels();
});

// 24/7 Voice Channel Setup
function setup247Channels() {
    client.guilds.cache.forEach(guild => {
        const channelId = getGuildSetting(guild.id, 'music_core', 'music_channel');
        if (channelId) {
            const channel = guild.channels.cache.get(channelId);
            if (channel && channel.type === ChannelType.GuildVoice) {
                join247Channel(guild.id, channel);
            }
        }
    });
}

function join247Channel(guildId, voiceChannel) {
    try {
        const connection = joinVoiceChannel({
            channelId: voiceChannel.id,
            guildId: guildId,
            adapterCreator: voiceChannel.guild.voiceAdapterCreator
        });
        
        twentyFourSevenChannels.set(guildId, { connection, channel: voiceChannel });
        console.log(`[MusicBot] Joined 24/7 voice channel: ${voiceChannel.name}`);
        
        connection.on(VoiceConnectionStatus.Disconnected, () => {
            console.log(`[MusicBot] Disconnected from 24/7 channel, reconnecting...`);
            setTimeout(() => join247Channel(guildId, voiceChannel), 5000);
        });
    } catch (error) {
        console.error('Error joining 24/7 channel:', error);
    }
}

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;
    
    const guildId = message.guild.id;
    
    // Load fresh config for this guild
    loadBotConfig();
    setupSpotifyAPI(guildId);
    setupYouTubeAPI(guildId);
    
    // Get prefix from config
    const prefix = getGuildSetting(guildId, 'music_core', 'bot_prefix', '!');
    if (!message.content.startsWith(prefix)) return;
    
    const args = message.content.slice(prefix.length).split(' ');
    const command = args[0].toLowerCase();
    
    // Initialize queue if not exists
    if (!musicQueues.has(guildId)) {
        musicQueues.set(guildId, new MusicQueue(guildId));
    }
    
    switch (command) {
        case 'play':
            await handlePlayCommand(message, args.slice(1).join(' '));
            break;
        case 'skip':
            await handleSkipCommand(message);
            break;
        case 'queue':
            await handleQueueCommand(message);
            break;
        case 'pause':
            await handlePauseCommand(message);
            break;
        case 'resume':
            await handleResumeCommand(message);
            break;
        case 'stop':
            await handleStopCommand(message);
            break;
        case 'volume':
            await handleVolumeCommand(message, args[1]);
            break;
        case 'loop':
            await handleLoopCommand(message);
            break;
        case 'nowplaying':
            await handleNowPlayingCommand(message);
            break;
        case 'help':
            await handleHelpCommand(message);
            break;
    }
});

async function handlePlayCommand(message, query) {
    
    // Check if command is enabled
    if (!getGuildSetting(message.guild.id, 'music_features', 'loop_enabled', true)) {
        return message.reply('Music commands are disabled!');
    }
    
    if (!query) {
        return message.reply('Please provide a song name or URL!');
    }
    
    // Check voice channel requirement
    if (getGuildSetting(message.guild.id, 'music_permissions', 'require_voice_channel', true)) {
        const voiceChannel = message.member.voice.channel;
        if (!voiceChannel) {
            return message.reply('You need to be in a voice channel to play music!');
        }
    }
    
    // Check DJ only mode
    if (getGuildSetting(message.guild.id, 'music_permissions', 'allow_dj_only', false)) {
        const djRole = getGuildSetting(message.guild.id, 'music_permissions', 'dj_role');
        if (djRole && !message.member.roles.cache.has(djRole)) {
            return message.reply('Only DJ members can use music commands!');
        }
    }
    
    const voiceChannel = message.member.voice.channel;
    
    let song = null;
    
    // Check if it's a YouTube URL
    if (query.includes('youtube.com') || query.includes('youtu.be')) {
        try {
            const videoInfo = await ytdl.getInfo(query);
            song = {
                title: videoInfo.videoDetails.title,
                url: videoInfo.videoDetails.video_url,
                thumbnail: videoInfo.videoDetails.thumbnails[0].url,
                duration: videoInfo.videoDetails.lengthSeconds
            };
        } catch (error) {
            console.error('Error getting YouTube video info:', error);
        }
    } else {
        // Search on YouTube first, then Spotify if needed
        song = await searchYouTube(query);
        if (!song) {
            song = await searchSpotify(query);
        }
    }
    
    if (!song) {
        return message.reply('Could not find the song!');
    }
    
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    
    queue.addSong(song);
    
    // Join voice channel if not already connected
    if (!voiceConnections.has(guildId)) {
        try {
            const connection = joinVoiceChannel({
                channelId: voiceChannel.id,
                guildId: guildId,
                adapterCreator: message.guild.voiceAdapterCreator
            });
            
            voiceConnections.set(guildId, connection);
            
            await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
            
            if (!queue.playing) {
                const firstSong = queue.getNextSong();
                if (firstSong) {
                    playSong(guildId, voiceChannel, firstSong);
                }
            }
        } catch (error) {
            console.error('Error joining voice channel:', error);
            return message.reply('Could not join the voice channel!');
        }
    } else if (!queue.playing) {
        const firstSong = queue.getNextSong();
        if (firstSong) {
            playSong(guildId, voiceChannel, firstSong);
        }
    }
    
    message.reply({
        embeds: [createMusicEmbed(
            'Added to Queue',
            `**${song.title}**\nPosition in queue: ${queue.songs.length}`,
            '#00ff00'
        )]
    });
}

async function handleSkipCommand(message) {
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    
    if (!queue || !queue.playing) {
        return message.reply('No song is currently playing!');
    }
    
    const player = audioPlayers.get(guildId);
    if (player) {
        player.stop();
        message.reply('Skipped the current song!');
    }
}

async function handleQueueCommand(message) {
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    
    if (!queue || queue.songs.length === 0) {
        return message.reply('The queue is empty!');
    }
    
    let queueList = queue.songs.map((song, index) => {
        return `${index + 1}. **${song.title}**`;
    }).join('\n');
    
    const embed = createMusicEmbed(
        'Music Queue',
        queueList,
        '#0099ff'
    );
    
    message.reply({ embeds: [embed] });
}

async function handlePauseCommand(message) {
    const guildId = message.guild.id;
    const player = audioPlayers.get(guildId);
    
    if (player && player.state.status === AudioPlayerStatus.Playing) {
        player.pause();
        message.reply('Paused the music!');
    } else {
        message.reply('No song is currently playing!');
    }
}

async function handleResumeCommand(message) {
    const guildId = message.guild.id;
    const player = audioPlayers.get(guildId);
    
    if (player && player.state.status === AudioPlayerStatus.Paused) {
        player.unpause();
        message.reply('Resumed the music!');
    } else {
        message.reply('The music is not paused!');
    }
}

async function handleStopCommand(message) {
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    const player = audioPlayers.get(guildId);
    const connection = voiceConnections.get(guildId);
    
    if (player) {
        player.stop();
    }
    
    if (connection) {
        connection.destroy();
        voiceConnections.delete(guildId);
    }
    
    if (queue) {
        queue.clear();
    }
    
    message.reply('Stopped the music and cleared the queue!');
}

async function handleVolumeCommand(message, volume) {
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    const player = audioPlayers.get(guildId);
    
    if (!volume) {
        return message.reply(`Current volume: ${queue.volume}%`);
    }
    
    const vol = parseInt(volume);
    if (isNaN(vol) || vol < 0 || vol > 100) {
        return message.reply('Please provide a volume between 0 and 100!');
    }
    
    queue.volume = vol;
    
    if (player && player.state.resource) {
        const resource = player.state.resource;
        resource.volume.setVolume(vol / 100);
    }
    
    message.reply(`Volume set to ${vol}%`);
}

async function handleLoopCommand(message) {
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    
    queue.loop = !queue.loop;
    message.reply(`Loop is now ${queue.loop ? 'enabled' : 'disabled'}`);
}

async function handleNowPlayingCommand(message) {
    const guildId = message.guild.id;
    const queue = musicQueues.get(guildId);
    
    if (!queue || !queue.nowPlaying) {
        return message.reply('No song is currently playing!');
    }
    
    const embed = createMusicEmbed(
        'Now Playing',
        `**${queue.nowPlaying.title}**\n${queue.nowPlaying.url}`,
        '#00ff00'
    );
    
    message.reply({ embeds: [embed] });
}

async function handleHelpCommand(message) {
    const guildId = message.guild.id;
    const prefix = getGuildSetting(guildId, 'music_core', 'bot_prefix', '!');
    
    const embed = createMusicEmbed(
        'Music Bot Commands',
        `**Music Commands:**
        \`${prefix}play <song/url>\` - Play a song from YouTube or Spotify
        \`${prefix}skip\` - Skip the current song
        \`${prefix}queue\` - Show the current queue
        \`${prefix}pause\` - Pause the current song
        \`${prefix}resume\` - Resume the paused song
        \`${prefix}stop\` - Stop the music and clear the queue
        \`${prefix}volume <0-100>\` - Set the volume
        \`${prefix}loop\` - Toggle loop mode
        \`${prefix}nowplaying\` - Show the currently playing song
        \`${prefix}help\` - Show this help message`,
        '#0099ff'
    );
    
    message.reply({ embeds: [embed] });
}

// Login to Discord
client.login(process.env.TOKEN);
