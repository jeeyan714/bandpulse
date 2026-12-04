package com.bandpulse.app.playback;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import com.bandpulse.app.MainActivity;

/**
 * Foreground playback service for the Android host. The web engine hands the
 * current tempo program to this service, which writes a sample-accurate click
 * stream to AudioTrack. It keeps a partial wake lock so the click survives the
 * screen turning off or the activity being backgrounded.
 */
public class MetronomePlaybackService extends Service {

    public static final String ACTION_START = "com.bandpulse.app.playback.START";
    public static final String ACTION_UPDATE = "com.bandpulse.app.playback.UPDATE";
    public static final String ACTION_STOP = "com.bandpulse.app.playback.STOP";

    public static final String EXTRA_BPM = "bpm";
    public static final String EXTRA_BEATS = "beatsPerBar";
    public static final String EXTRA_SUBDIVISION = "subdivision";
    public static final String EXTRA_DENOMINATOR = "denominator";
    public static final String EXTRA_START_TICK = "startTick";
    public static final String EXTRA_START_DELAY = "startDelayMs";
    public static final String EXTRA_TOTAL_TICKS = "totalTicks";
    public static final String EXTRA_VOLUME = "volume";
    public static final String EXTRA_SOUND = "sound";
    public static final String EXTRA_TITLE = "title";

    private static final String CHANNEL_ID = "bandpulse-playback";
    private static final int NOTIFICATION_ID = 0xBA7D;
    private static final int SAMPLE_RATE = 48_000;
    private static final int ACCENT = 0;
    private static final int BEAT = 1;
    private static final int SUB = 2;

    private final Object engineLock = new Object();
    private volatile Config config;
    private volatile AudioTrack audioTrack;
    private PowerManager.WakeLock wakeLock;
    private String currentSound = "";
    private float[] accentClick;
    private float[] beatClick;
    private float[] subClick;

    private static final class Config {
        final float bpm;
        final int beatsPerBar;
        final int subdivision;
        final int denominator;
        final int startTick;
        final float startDelayMs;
        final int totalTicks;
        final float volume;
        final String sound;
        final String title;

        Config(
            float bpm,
            int beatsPerBar,
            int subdivision,
            int denominator,
            int startTick,
            float startDelayMs,
            int totalTicks,
            float volume,
            String sound,
            String title
        ) {
            this.bpm = Math.max(20f, Math.min(400f, bpm));
            this.beatsPerBar = Math.max(1, beatsPerBar);
            this.subdivision = Math.max(1, Math.min(4, subdivision));
            this.denominator = denominator > 0 ? denominator : 4;
            this.startTick = startTick;
            this.startDelayMs = Math.max(0f, startDelayMs);
            this.totalTicks = totalTicks;
            this.volume = Math.max(0f, Math.min(1f, volume));
            this.sound = sound == null ? "classic" : sound;
            this.title = title == null ? "" : title;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "BandPulse playback",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps the click running with the screen off.");
            channel.setSound(null, null);
            manager.createNotificationChannel(channel);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopPlayback();
            return START_NOT_STICKY;
        }

        Config next = readConfig(intent);
        if (next == null) {
            stopPlayback();
            return START_NOT_STICKY;
        }

        startForeground(NOTIFICATION_ID, buildNotification(next.title));
        acquireWakeLock();
        if (ACTION_START.equals(action) || audioTrack == null) {
            startEngine(next);
        } else {
            updateEngine(next);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopPlayback();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Config readConfig(Intent intent) {
        float bpm = intent.getFloatExtra(EXTRA_BPM, 120f);
        int beats = intent.getIntExtra(EXTRA_BEATS, 4);
        int subdivision = intent.getIntExtra(EXTRA_SUBDIVISION, 1);
        int denominator = intent.getIntExtra(EXTRA_DENOMINATOR, 4);
        int startTick = intent.getIntExtra(EXTRA_START_TICK, 0);
        float startDelayMs = intent.getFloatExtra(EXTRA_START_DELAY, 0f);
        int totalTicks = intent.getIntExtra(EXTRA_TOTAL_TICKS, -1);
        float volume = intent.getFloatExtra(EXTRA_VOLUME, 0.9f);
        String sound = intent.getStringExtra(EXTRA_SOUND);
        String title = intent.getStringExtra(EXTRA_TITLE);
        return new Config(
            bpm,
            beats,
            subdivision,
            denominator,
            startTick,
            startDelayMs,
            totalTicks,
            volume,
            sound,
            title
        );
    }

    private Notification buildNotification(String title) {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(
            this,
            0,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String text = title == null || title.isEmpty()
            ? "The click continues with the screen off."
            : title + " · click continues with the screen off.";
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("BandPulse is playing")
            .setContentText(text)
            .setContentIntent(pending)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private void acquireWakeLock() {
        if (wakeLock == null) {
            PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
            if (power == null) return;
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BandPulse:click");
            wakeLock.setReferenceCounted(false);
        }
        if (!wakeLock.isHeld()) wakeLock.acquire();
    }

    private void startEngine(Config next) {
        synchronized (engineLock) {
            stopEngineLocked();
            config = next;
            buildTrack(next);
        }
    }

    private void updateEngine(Config next) {
        synchronized (engineLock) {
            Config previous = config;
            boolean soundChanged = previous == null || !previous.sound.equals(next.sound);
            boolean timingChanged =
                previous == null ||
                previous.bpm != next.bpm ||
                previous.beatsPerBar != next.beatsPerBar ||
                previous.subdivision != next.subdivision ||
                previous.denominator != next.denominator;
            config = next;
            if (audioTrack == null || soundChanged || timingChanged) {
                stopEngineLocked();
                buildTrack(next);
            } else {
                audioTrack.setVolume(next.volume);
            }
        }
    }

    private void stopEngineLocked() {
        AudioTrack track = audioTrack;
        audioTrack = null;
        if (track != null) {
            try {
                track.pause();
            } catch (Exception ignored) {
                // Already stopped.
            }
            try {
                track.flush();
            } catch (Exception ignored) {
                // Already flushed.
            }
            try {
                track.release();
            } catch (Exception ignored) {
                // Already released.
            }
        }
    }

    private void stopPlayback() {
        synchronized (engineLock) {
            stopEngineLocked();
        }
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    /**
     * Builds one count-in + one bar as a static PCM buffer and loops it on the
     * AudioTrack hardware. Unlike a streaming writer this cannot underrun when
     * the app/main thread is briefly busy, which was the source of random
     * dropped/glitched clicks.
     */
    private void buildTrack(Config program) {
        ensureClicks(program.sound);
        double tickSamples = samplesPerTick(program);
        int barTicks = Math.max(1, program.beatsPerBar * program.subdivision);
        int preTicks = program.startTick < 0 ? -program.startTick : 0;
        int firstTick = program.startTick;
        long delaySamples = Math.round((program.startDelayMs / 1000.0) * SAMPLE_RATE);
        long loopStart = delaySamples + Math.round(preTicks * tickSamples);
        long loopEnd = loopStart + Math.round(barTicks * tickSamples);
        // A bar larger than this would be pathological (minutes long) and
        // exhaust the process; fail closed instead of allocating it.
        if (loopEnd <= loopStart || loopEnd > 8_000_000L) return;

        float[] mix = new float[(int) loopEnd];
        int totalTicks = preTicks + barTicks;
        for (int i = 0; i < totalTicks; i += 1) {
            int tick = firstTick + i;
            long offset = delaySamples + Math.round(i * tickSamples);
            boolean loopTick = i >= preTicks;
            int kind = clickKind(tick, program);
            float[] click = kind == ACCENT ? accentClick : kind == SUB ? subClick : beatClick;
            mixClick(mix, offset, click, loopStart, loopEnd, loopTick);
        }

        short[] pcm = new short[mix.length];
        for (int i = 0; i < mix.length; i += 1) {
            float value = Math.max(-1f, Math.min(1f, mix[i]));
            pcm[i] = (short) (value * 32767f);
        }

        int minBytes = AudioTrack.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        );
        int bufferBytes = Math.max(minBytes, pcm.length * 2);
        AudioTrack track;
        try {
            track = new AudioTrack.Builder()
                .setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                .setAudioFormat(
                    new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(SAMPLE_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes(bufferBytes)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .build();
            int written = track.write(pcm, 0, pcm.length);
            if (written < 0) {
                track.release();
                return;
            }
            track.setLoopPoints((int) loopStart, (int) loopEnd, -1);
            // Start at the beginning so a count-in (before loopStart) plays
            // once; subsequent passes loop only the bar.
            track.setPlaybackHeadPosition(0);
            track.setVolume(program.volume);
            track.play();
        } catch (Exception error) {
            return;
        }
        audioTrack = track;
    }

    private double samplesPerTick(Config program) {
        return (60.0 / program.bpm) * (4.0 / program.denominator) / program.subdivision * SAMPLE_RATE;
    }

    private int clickKind(int tickIndex, Config program) {
        int barTicks = Math.max(1, program.beatsPerBar * program.subdivision);
        if (Math.floorMod(tickIndex, barTicks) == 0) return ACCENT;
        if (Math.floorMod(tickIndex, program.subdivision) != 0) return SUB;
        return BEAT;
    }

    private void mixClick(
        float[] mix,
        long offset,
        float[] click,
        long loopStart,
        long loopEnd,
        boolean loopTick
    ) {
        if (click == null) return;
        for (int i = 0; i < click.length; i += 1) {
            long index = offset + i;
            if (index < 0) continue;
            if (loopTick && index >= loopEnd) {
                index = loopStart + (index - loopEnd);
                if (index < loopStart || index >= loopEnd) continue;
            }
            if (index >= mix.length) continue;
            mix[(int) index] += click[i];
        }
    }

    private void ensureClicks(String sound) {
        if (sound.equals(currentSound) && accentClick != null) return;
        currentSound = sound;
        if ("mechanical".equals(sound)) {
            accentClick = renderClick(2200f, 1.0f, 0.022f, 0.55f, "triangle", 0.4f);
            beatClick = renderClick(1650f, 0.7f, 0.018f, 0.42f, "triangle", 0.3f);
            subClick = renderClick(1500f, 0.22f, 0.01f, 0.15f, "triangle", 0.15f);
        } else if ("beep".equals(sound)) {
            accentClick = renderClick(1318f, 0.8f, 0.065f, 0.01f, "sine", 0f);
            beatClick = renderClick(988f, 0.5f, 0.055f, 0.005f, "sine", 0f);
            subClick = renderClick(880f, 0.18f, 0.035f, 0f, "sine", 0f);
        } else if ("wood".equals(sound)) {
            accentClick = renderClick(1760f, 0.95f, 0.019f, 0.85f, "sine", 0.35f);
            beatClick = renderClick(1400f, 0.55f, 0.014f, 0.55f, "sine", 0.25f);
            subClick = renderClick(1200f, 0.2f, 0.009f, 0.25f, "sine", 0.15f);
        } else if ("tick".equals(sound)) {
            accentClick = renderClick(2240f, 0.65f, 0.012f, 0.4f, "triangle", 0f);
            beatClick = renderClick(1800f, 0.4f, 0.009f, 0.22f, "triangle", 0f);
            subClick = renderClick(1400f, 0.15f, 0.007f, 0.1f, "triangle", 0f);
        } else {
            accentClick = renderClick(1568f, 1.0f, 0.032f, 0.35f, "sine", 0.18f);
            beatClick = renderClick(1046f, 0.62f, 0.026f, 0.16f, "sine", 0.18f);
            subClick = renderClick(900f, 0.22f, 0.016f, 0.05f, "sine", 0.18f);
        }
    }

    private static float[] renderClick(
        float frequency,
        float gain,
        float decay,
        float noiseAmount,
        String wave,
        float overtoneGain
    ) {
        int length = Math.max(1, (int) (SAMPLE_RATE * decay * 2.5f));
        float[] data = new float[length];
        int seed = 0x2f6e2b1;
        for (int i = 0; i < length; i += 1) {
            float t = i / (float) SAMPLE_RATE;
            float envelope = (float) Math.exp(-t / decay);
            seed = seed * 1664525 + 1013904223;
            float noise = ((seed >>> 0) / (float) 0xffffffffL) * 2f - 1f;
            float attack = Math.min(1f, t / 0.0015f);
            float phase = (float) Math.sin(2.0 * Math.PI * frequency * t);
            float tone = "square".equals(wave)
                ? Math.signum(phase)
                : "triangle".equals(wave)
                    ? (float) ((2.0 / Math.PI) * Math.asin(phase))
                    : phase;
            float overtone = (float) Math.sin(2.0 * Math.PI * frequency * 2.02 * t) * overtoneGain;
            data[i] = (tone + overtone) * envelope * attack * gain * 0.6f
                + noise * noiseAmount * envelope * 0.35f;
        }
        return data;
    }
}
