# BetterScreenshare

BetterScreenshare adds controls for Discord desktop screen sharing. It can override a stream's resolution, frame rate, video bitrate, audio bitrate, video codec, keyframe interval, and HDR option. It also adds a Quick Presets dialog to stream context menus.

> These options change the stream settings sent by Discord. They do not guarantee that Discord, your GPU, your network, or the viewer's device can capture, encode, transmit, or display the selected quality. Very high resolutions and frame rates can cause poor performance or unstable streams.

## Features

- Resolution presets from 240p through 8K, plus custom width and height.
- Custom frame rate, including values below 30 FPS.
- Optional video bitrate override, capped by the plugin at 10,000 Kbps.
- Optional audio bitrate and video codec overrides.
- Optional keyframe interval and HDR setting.
- Quick Settings dialog in stream context menus for changing resolution and frame rate.
- Attempts to update an active stream when applying changes from Quick Settings.
- Adjusts the stream quality badge to show configured resolution and frame rate when those overrides are enabled.

## Installation

1. Place this folder at `src/userplugins/BetterScreenshare` in your Equicord source checkout.
2. Build Equicord using the instructions for your checkout.
3. Restart Discord.
4. Enable **BetterScreenshare** in Equicord's plugin settings.

## Configuration

Open **Equicord Settings → Plugins → BetterScreenshare**. Each override has an enable switch and a value setting. Disabled overrides leave Discord's normal value in effect.

| Option | Default | Description |
|---|---:|---|
| Resolution override | Off | Set a custom width and height. The Quick Settings dialog offers presets from 240p to 8K. |
| Width / Height | 1920 × 1080 | Custom resolution, in pixels. |
| Frame rate override | Off | Set the stream frame rate. |
| Frame rate | 60 FPS | Requested frame rate. |
| Video bitrate override | Off | Set the requested video bitrate. The plugin caps this at 10,000 Kbps. |
| Video bitrate | 8,000 Kbps | Requested video bitrate. |
| Audio bitrate override | Off | Set the screenshare audio bitrate. |
| Audio bitrate | 128 Kbps | Requested audio bitrate. |
| Video codec override | Off | Choose H264, VP8, VP9, or AV1. |
| Video codec | H264 | Requested codec. Actual codec availability depends on Discord and the system. |
| Keyframe interval override | Off | Set the keyframe interval in milliseconds. |
| Keyframe interval | 0 ms | Value passed through the plugin's encoding override path. |
| HDR | Off | Enable the plugin's HDR option. |

## Quick Settings

Right-click a stream or open the stream options menu and choose **⚙ Quick Presets**. Select a resolution preset (or Custom), enter a frame rate, then choose **Apply**. Applying enables resolution and frame rate overrides and attempts to update active stream connections captured by the plugin.

The Quick Settings dialog only exposes resolution and frame rate. Configure bitrate, codec, audio, keyframe interval, and HDR from plugin settings.

## Notes and limitations

- This plugin targets the desktop Equicord/Discord client. It is not intended for the browser client.
- Discord may ignore or clamp values based on account features, server limits, available hardware, and its current implementation.
- Selecting a high resolution, frame rate, or bitrate can increase GPU/CPU load and network use. Choose values your machine and connection can sustain.
- AV1 availability depends on Discord's encoder support and compatible hardware; the setting description notes RTX 40-series GPUs.
- Discord updates can change the internal code this plugin patches. If an override stops working after an update, check the Equicord console for patch or runtime errors.

## Credits

- Equicord userplugin by **JellyBean**.
- Built for [Equicord](https://github.com/Equicord/Equicord), based on Vencord.

## License

GPL-3.0-or-later. See the repository's license for the full license text.
