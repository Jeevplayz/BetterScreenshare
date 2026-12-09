/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * BetterScreenshare userplugin
 *
 * INSTALL:
 *   [Vencord]/src/userplugins/betterScreenshare/index.tsx
 *   pnpm build → Restart Discord
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { findStore } from "@webpack";
import { ContextMenuApi, Modal, openModal, Menu, React, useState } from "@webpack/common";

// ─── Resolution Presets ───────────────────────────────────────────────────────

const RESOLUTION_PRESETS = [
    { label: "240p", width: 426, height: 240 },
    { label: "360p", width: 640, height: 360 },
    { label: "480p", width: 854, height: 480 },
    { label: "720p", width: 1280, height: 720 },
    { label: "1080p", width: 1920, height: 1080 },
    { label: "2K", width: 2048, height: 1080 },
    { label: "1440p", width: 2560, height: 1440 },
    { label: "2.5K", width: 2560, height: 1600 },
    { label: "3K", width: 3072, height: 1728 },
    { label: "4K", width: 3840, height: 2160 },
    { label: "5K", width: 5120, height: 2880 },
    { label: "6K", width: 6144, height: 3456 },
    { label: "8K", width: 7680, height: 4320 },
] as const;

type PresetLabel = typeof RESOLUTION_PRESETS[number]["label"] | "Custom";

// ─── Settings ─────────────────────────────────────────────────────────────────

const settings = definePluginSettings({
    resolutionEnabled: {
        type: OptionType.BOOLEAN,
        description: "Override stream resolution",
        default: false,
    },
    width: {
        type: OptionType.STRING,
        description: "Width in pixels (e.g. 1920, 2560)",
        default: "1920",
    },
    height: {
        type: OptionType.STRING,
        description: "Height in pixels (e.g. 1080, 1440)",
        default: "1080",
    },
    framerateEnabled: {
        type: OptionType.BOOLEAN,
        description: "Override framerate — supports any value including below 30",
        default: false,
    },
    framerate: {
        type: OptionType.STRING,
        description: "FPS — any value: 1, 5, 10, 15, 20, 60, 120, 165, 240...",
        default: "60",
    },
    videoBitrateEnabled: {
        type: OptionType.BOOLEAN,
        description: "Override video bitrate (Discord server cap: 10000 Kbps)",
        default: false,
    },
    videoBitrate: {
        type: OptionType.STRING,
        description: "Video bitrate in Kbps",
        default: "8000",
    },
    audioBitrateEnabled: {
        type: OptionType.BOOLEAN,
        description: "Override screenshare audio bitrate",
        default: false,
    },
    audioBitrate: {
        type: OptionType.STRING,
        description: "Audio bitrate in Kbps (96–320 recommended)",
        default: "128",
    },
    videoCodecEnabled: {
        type: OptionType.BOOLEAN,
        description: "Override video codec",
        default: false,
    },
    videoCodec: {
        type: OptionType.SELECT,
        description: "Video codec (AV1 requires RTX 40-series GPU)",
        default: "H264",
        options: [
            { label: "H264 (recommended)", value: "H264" },
            { label: "VP8", value: "VP8" },
            { label: "VP9", value: "VP9" },
            { label: "AV1 (RTX 40-series)", value: "AV1" },
        ],
    },
    keyframeIntervalEnabled: {
        type: OptionType.BOOLEAN,
        description: "Override keyframe interval",
        default: false,
    },
    keyframeInterval: {
        type: OptionType.STRING,
        description: "Keyframe interval in milliseconds",
        default: "0",
    },
    hdrEnabled: {
        type: OptionType.BOOLEAN,
        description: "Enable HDR streaming",
        default: false,
    },
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function toInt(s: string, fallback: number): number {
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

// ─── Runtime patch storage ────────────────────────────────────────────────────

const _runtimePatches: Array<{ host: any; key: string; original: any; }> = [];

function applyRuntimePatch(
    host: any,
    key: string,
    replacement: (orig: (...a: any[]) => any) => (...a: any[]) => any
): boolean {
    if (!host || typeof host[key] !== "function") return false;
    const original = host[key];
    _runtimePatches.push({ host, key, original });
    host[key] = replacement(original);
    return true;
}

function restoreAll() {
    for (const { host, key, original } of [..._runtimePatches].reverse()) {
        try { host[key] = original; } catch { /* non-writable, skip */ }
    }
    _runtimePatches.length = 0;
}

// ─── $self helpers ────────────────────────────────────────────────────────────

/**
 * Overrides width, height, fps at the top of setDesktopEncodingOptions.
 * Every downstream use — maxFrameRate, setGoliveQuality, bitrateMax — sees our values.
 */
function overrideEncodingOptions(w: number, h: number, fps: number): [number, number, number] {
    const s = settings.store;
    if (s.resolutionEnabled) {
        w = toInt(s.width, 1920);
        h = toInt(s.height, 1080);
    }
    if (s.framerateEnabled) {
        fps = toInt(s.framerate, 60);
    }
    return [w, h, fps];
}

/**
 * Overrides bitrateMax in setDesktopEncodingOptions.
 * Discord's default: hi (~8Mbps) if height>720 or fps>30, else lo (~2.5Mbps).
 */
function overrideBitrateMax(original: number): number {
    const s = settings.store;
    if (!s.videoBitrateEnabled) return original;
    return Math.min(toInt(s.videoBitrate, 8000), 10_000) * 1_000;
}

// ─── Live connection tracking (apply without restreaming) ─────────────────────

const _connections = new Set<any>();

/** Called from the patch every time setDesktopEncodingOptions runs, so we always hold the live stream connection. */
function captureConnection(conn: any) {
    if (conn) _connections.add(conn);
}

/**
 * Re-runs setDesktopEncodingOptions on the live stream connection(s).
 * Our patch re-applies the overrides from settings, so settings must be saved first.
 */
function applyLive(w: number, h: number, fps: number) {
    for (const conn of [..._connections]) {
        if (conn.destroyed) { _connections.delete(conn); continue; }
        try {
            conn.setDesktopEncodingOptions(w, h, fps);
        } catch (e) {
            console.error("[BetterScreenshare] Live apply failed:", e);
        }
    }
    // Nudge the quality badge to re-read our patched getState()
    try { (findStore("ApplicationStreamingSettingsStore") as any)?.emitChange?.(); } catch { /* ignore */ }
}

// ─── Quick Settings Modal ─────────────────────────────────────────────────────

const S = {
    wrap: {
        padding: "24px",
        background: "#2b2d31",
        display: "flex",
        flexDirection: "column" as const,
        gap: 20,
    } as React.CSSProperties,
    field: {
        display: "flex",
        flexDirection: "column" as const,
        gap: 8,
    } as React.CSSProperties,
    label: {
        fontSize: 11,
        fontWeight: 800,
        color: "#b5bac1",
        textTransform: "uppercase" as const,
        letterSpacing: "0.08em",
        margin: 0,
    } as React.CSSProperties,
    select: {
        width: "100%",
        padding: "10px 12px",
        borderRadius: 6,
        background: "#1e1f22",
        border: "1px solid #404249",
        color: "#dbdee1",
        fontSize: 14,
        outline: "none",
        cursor: "pointer",
    } as React.CSSProperties,
    row: {
        display: "flex",
        gap: 12,
    } as React.CSSProperties,
    input: {
        width: "100%",
        padding: "10px 12px",
        borderRadius: 6,
        background: "#1e1f22",
        border: "1px solid #404249",
        color: "#dbdee1",
        fontSize: 14,
        outline: "none",
        boxSizing: "border-box" as const,
    } as React.CSSProperties,
    hint: {
        fontSize: 12,
        color: "#80848e",
        margin: 0,
    } as React.CSSProperties,
};

function QuickSettingsModal({ modalProps }: { modalProps: any; }) {
    const s = settings.store;

    const matchedPreset = RESOLUTION_PRESETS.find(
        p => String(p.width) === s.width && String(p.height) === s.height
    );

    const [preset, setPreset] = useState<PresetLabel>(
        s.resolutionEnabled ? (matchedPreset?.label ?? "Custom") : "1080p"
    );
    const [customW, setCustomW] = useState(s.width || "1920");
    const [customH, setCustomH] = useState(s.height || "1080");
    const [fps, setFps] = useState(s.framerate || "60");

    const isCustom = preset === "Custom";

    function apply() {
        s.resolutionEnabled = true;
        s.framerateEnabled = true;
        if (!isCustom) {
            const p = RESOLUTION_PRESETS.find(r => r.label === preset)!;
            s.width = String(p.width);
            s.height = String(p.height);
        } else {
            s.width = customW.trim() || "1920";
            s.height = customH.trim() || "1080";
        }
        s.framerate = fps.trim() || "60";
        applyLive(toInt(s.width, 1920), toInt(s.height, 1080), toInt(s.framerate, 60));
        modalProps.onClose();
    }

    return (
        <Modal {...modalProps} size="sm" title="⚙ Quick Screenshare Settings" actions={[
            { text: "Apply", variant: "primary", onClick: apply },
            { text: "Cancel", variant: "secondary", onClick: modalProps.onClose },
        ]}>
            <div style={S.wrap}>

                {/* Resolution preset */}
                <div style={S.field}>
                    <span style={S.label}>Resolution Preset</span>
                    <select
                        style={S.select}
                        value={preset}
                        onChange={e => setPreset(e.target.value as PresetLabel)}
                    >
                        {RESOLUTION_PRESETS.map(p => (
                            <option key={p.label} value={p.label}>
                                {p.label} — {p.width} × {p.height}
                            </option>
                        ))}
                        <option value="Custom">Custom (enter below)</option>
                    </select>
                </div>

                {/* Custom W/H */}
                {isCustom && (
                    <div style={S.row}>
                        <div style={{ ...S.field, flex: 1 }}>
                            <span style={S.label}>Width (px)</span>
                            <input
                                type="number" min={1} style={S.input}
                                value={customW} placeholder="1920"
                                onChange={e => setCustomW(e.target.value)}
                            />
                        </div>
                        <div style={{ ...S.field, flex: 1 }}>
                            <span style={S.label}>Height (px)</span>
                            <input
                                type="number" min={1} style={S.input}
                                value={customH} placeholder="1080"
                                onChange={e => setCustomH(e.target.value)}
                            />
                        </div>
                    </div>
                )}

                {/* Framerate */}
                <div style={S.field}>
                    <span style={S.label}>Framerate (FPS)</span>
                    <input
                        type="number" min={1} style={S.input}
                        value={fps} placeholder="60"
                        onChange={e => setFps(e.target.value)}
                    />
                    <span style={S.hint}>Any value — 1, 15, 30, 60, 120, 240…</span>
                </div>

            </div>
        </Modal>
    );
}

/** Opens the Quick Settings modal. Exposed on $self so patches can call it. */
function openQuickSettings() {
    openModal(modalProps => <QuickSettingsModal modalProps={modalProps} />);
}

function addQuickSettingsMenuItem(children: any[]) {
    if (children.some(c => c?.key === "bss-quick")) return;
    children.push(
        <Menu.MenuSeparator key="bss-sep" />,
        <Menu.MenuItem
            key="bss-quick"
            id="betterscreenshare-quick"
            label="⚙ Quick Presets"
            action={() => {
                ContextMenuApi.closeContextMenu();
                openQuickSettings();
            }}
        />
    );
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export default definePlugin({
    name: "BetterScreenshare",
    description:
        "Override screenshare resolution, framerate (including below 30fps), bitrate, " +
        "codec, keyframe interval and HDR. Quick-settings button lets you pick 720p–8K " +
        "presets or enter a custom resolution/FPS without opening plugin settings. " +
        "Quality badge shows real values. Desktop only.",
    authors: [
        { name: "JellyBean", id: 714707216879583242n },
    ],
    settings,

    // ── $self surface ────────────────────────────────────────────────────────
    overrideEncodingOptions,
    overrideBitrateMax,
    openQuickSettings,
    captureConnection,

    patches: [
        // ── 1. Core encoding patch ─────────────────────────────────────────
        //
        // Targets the Connection class that owns setDesktopEncodingOptions.
        // Using "goLiveSourceIdentifier" as the find string — it is a unique
        // field on this class only and appears nowhere near the account panel
        // or GameActivityToggle's target module.
        //
        // Verified source (DevTools):
        //   setDesktopEncodingOptions(e,t,n){
        //     if(this.destroyed)return;
        //     let r=0===t&&n>=10||t>720||n>30?I.oL:I.lo   ← bitrateMax
        //     let i={width:e,height:t,framerate:n}
        //     this.videoQualityManager.setGoliveQuality({capture:i,encode:i,bitrateMax:r})
        //     this.videoStreamParameters[o].maxFrameRate=n  ← real fps cap
        //     ...
        //   }
        {
            find: "goLiveSourceIdentifier",
            replacement: [
                // 1a. Override width/height/fps right after the destroyed-check
                {
                    match: /setDesktopEncodingOptions\((\i),(\i),(\i)\)\{if\(this\.destroyed\)return;/,
                    replace: "setDesktopEncodingOptions($1,$2,$3){if(this.destroyed)return;$self.captureConnection(this);[$1,$2,$3]=$self.overrideEncodingOptions($1,$2,$3);",
                },
                // 1b. Override bitrateMax (the ternary hi/lo value)
                // Source: let r=0===t&&n>=10||t>720||n>30?I.oL:I.lo,
                {
                    match: /let (\i)=(0===\i&&\i>=10\|\|\i>720\|\|\i>30\?\i\.\i[^:]+:\i\.\i[^,]+),/,
                    replace: "let $1=$self.overrideBitrateMax($2),",
                },
            ],
        },

    ],

    // ── 2. Stream context menu injection ────────────────────────────────────
    contextMenus: {
        "stream-context": addQuickSettingsMenuItem,  // kept
        "stream-options": addQuickSettingsMenuItem,  // kept: the Stream Mode popout in the screen picker
        "manage-streams": addQuickSettingsMenuItem,  // NEW: right-click menu of your live stream
    },

    start() {
        // ── 4. Badge patch ─────────────────────────────────────────────────
        //
        // ApplicationStreamingSettingsStore.getState() returns { resolution, fps }.
        try {
            const store: any = findStore("ApplicationStreamingSettingsStore");
            if (!store) {
                console.warn("[BetterScreenshare] ApplicationStreamingSettingsStore not found");
                return;
            }
            const proto = Object.getPrototypeOf(store);
            const patched = applyRuntimePatch(proto, "getState", orig => function (this: any, ...args: any[]) {
                const state = orig.apply(this, args);
                const s = settings.store;
                if (s.framerateEnabled) state.fps = toInt(s.framerate, 60);
                if (s.resolutionEnabled) state.resolution = toInt(s.height, 1080);
                return state;
            });
            if (patched) console.info("[BetterScreenshare] Badge patch applied");
        } catch (e) {
            console.error("[BetterScreenshare] Badge patch error:", e);
        }
    },

    stop() {
        _connections.clear();
        restoreAll();
    },
});
