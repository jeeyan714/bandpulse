package com.bandpulse.app;

import android.content.Intent;

import androidx.core.content.ContextCompat;

import com.bandpulse.app.playback.MetronomePlaybackService;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Bridges the host stage to the foreground metronome service. The service owns
 * audio so the click continues when the WebView is backgrounded or the screen
 * is off.
 */
@CapacitorPlugin(name = "BackgroundMetronome")
public class BackgroundMetronomePlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        dispatch(call, MetronomePlaybackService.ACTION_START);
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        dispatch(call, MetronomePlaybackService.ACTION_UPDATE);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MetronomePlaybackService.class));
        call.resolve();
    }

    private void dispatch(PluginCall call, String action) {
        Intent intent = new Intent(getContext(), MetronomePlaybackService.class);
        intent.setAction(action);
        intent.putExtra(MetronomePlaybackService.EXTRA_BPM, call.getFloat("bpm", 120f));
        intent.putExtra(MetronomePlaybackService.EXTRA_BEATS, call.getInt("beatsPerBar", 4));
        intent.putExtra(MetronomePlaybackService.EXTRA_SUBDIVISION, call.getInt("subdivision", 1));
        intent.putExtra(MetronomePlaybackService.EXTRA_DENOMINATOR, call.getInt("denominator", 4));
        intent.putExtra(MetronomePlaybackService.EXTRA_START_TICK, call.getInt("startTick", 0));
        intent.putExtra(MetronomePlaybackService.EXTRA_START_DELAY, call.getFloat("startDelayMs", 0f));
        intent.putExtra(MetronomePlaybackService.EXTRA_TOTAL_TICKS, call.getInt("totalTicks", -1));
        intent.putExtra(MetronomePlaybackService.EXTRA_VOLUME, call.getFloat("volume", 0.9f));
        intent.putExtra(MetronomePlaybackService.EXTRA_SOUND, call.getString("sound", "classic"));
        intent.putExtra(MetronomePlaybackService.EXTRA_TITLE, call.getString("title", ""));
        ContextCompat.startForegroundService(getContext(), intent);
    }
}
