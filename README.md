# MusicBot

A Discord music bot with support for Spotify, YouTube, and Google Cloud services.

## Features

- **YouTube Support**: Play songs directly from YouTube URLs or search by name
- **Spotify Integration**: Search for songs on Spotify and play them via YouTube
- **Google Cloud API**: Uses YouTube Data API for enhanced search capabilities
- **Music Queue Management**: Add, skip, pause, resume, and stop music
- **Volume Control**: Adjust volume from 0-100%
- **Loop Mode**: Toggle loop for current song
- **Voice Channel Integration**: Automatically joins and manages voice connections

## Commands

- `!play <song/url>` - Play a song from YouTube or Spotify
- `!skip` - Skip the current song
- `!queue` - Show the current queue
- `!pause` - Pause the current song
- `!resume` - Resume the paused song
- `!stop` - Stop the music and clear the queue
- `!volume <0-100>` - Set the volume
- `!loop` - Toggle loop mode
- `!nowplaying` - Show the currently playing song
- `!help` - Show help message

## Installation

### Option 1: Manual Installation
1. Copy the `.env.example` file to `.env` and fill in your API credentials
2. Install dependencies: `npm install`
3. Start the bot: `node index.js`

### Option 2: Deployment System (Recommended)
1. Deploy through the web dashboard
2. The system will automatically:
   - Clone the repository
   - Install dependencies
   - Create `.env` file with provided TOKEN
   - Start the bot with PM2
   - Extract Client ID from TOKEN automatically

## Required API Credentials

### Discord Bot Token
- Create a bot at [Discord Developer Portal](https://discord.com/developers/applications)
- Enable the following intents:
  - Guilds
  - Guild Members
  - Guild Messages
  - Message Content
  - Guild Voice States

### Spotify API
- Create an app at [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)
- Get your Client ID and Client Secret

### Google API Key
- Create a project at [Google Cloud Console](https://console.cloud.google.com/)
- Enable YouTube Data API v3
- Create an API key

## Dependencies

- `discord.js` - Discord API wrapper
- `@discordjs/voice` - Discord voice support
- `ytdl-core` - YouTube downloader
- `spotify-web-api-node` - Spotify API wrapper
- `googleapis` - Google API wrapper
- `play-dl` - Audio streaming support

## Structure

```
MusicBot/
- index.js          # Entry point
- bot-core.js       # Main bot logic
- package.json      # Dependencies
- .env.example      # Environment variables template
- config.json       # Bot configuration
- README.md         # This file
```

## Usage

1. Invite the bot to your Discord server
2. Join a voice channel
3. Use `!play <song name>` to start playing music
4. Use other commands to control playback

## License

MIT License
