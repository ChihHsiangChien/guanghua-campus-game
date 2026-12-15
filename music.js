/*
 * music.js - per-mode procedural background music for the Guanghua campus game.
 *
 * Integration (done by the caller):
 *   - Load this file from index.html.
 *   - Call ModeMusic.setMode(mode) whenever the game mode changes.
 *   - Call ModeMusic.setMuted(true/false) from the mute button.
 *   - Disable the old adventure music in game.js so the two do not overlap.
 *
 * Design notes:
 *   - Everything is synthesized with WebAudio; there are no audio assets.
 *   - No AudioContext is created before the first pointerdown/keydown, so
 *     the browser autoplay policy is respected and setMode() never throws
 *     or logs an autoplay warning when called early. The requested mode is
 *     remembered as pending and starts on the first user gesture.
 *   - One shared AudioContext, one master gain (0.32, kept low so sound
 *     effects stay on top), one gain bus per active track. Switching modes
 *     crossfades the old and new buses over about 0.6 seconds; modes that
 *     share a track (walk/orbit, game/menu/paused/over/upgrade/win) keep
 *     playing without restarting.
 *   - Scheduling is a 90 ms setInterval with a lookahead window; each
 *     track is { bpm, stepsPerBeat, pattern(step, time, bus) } and loops
 *     by taking the step modulo its own pattern length.
 *   - The white-noise buffer used by drums/wind is created once and pooled.
 *   - musou is intentionally silent: that mode already has its own war
 *     drum system, so setMode('musou') just fades this music out.
 */
(function () {
  'use strict';

  var MASTER_VOLUME = 0.32;
  var FADE_SECONDS = 0.6;
  var TICK_MS = 90;
  var LOOKAHEAD_SECONDS = 0.28;

  /* ------------------------------------------------------------------ */
  /* Small music helpers                                                 */
  /* ------------------------------------------------------------------ */

  function midiFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /* ------------------------------------------------------------------ */
  /* Audio graph state                                                   */
  /* ------------------------------------------------------------------ */

  var ctx = null;          // the single AudioContext, created on gesture
  var master = null;       // master gain -> compressor -> destination
  var noiseBuffer = null;  // pooled white-noise buffer
  var bus = null;          // gain node of the currently playing track
  var timer = null;        // scheduler interval id
  var step = 0;            // next step index to schedule
  var nextStepTime = 0;    // AudioContext time of the next step
  var muted = false;
  var requestedMode = null; // last mode name passed to setMode()
  var activeTrack = null;   // canonical track key currently scheduled

  /* Mode name -> canonical track key. null means deliberately silent. */
  var MODE_TO_TRACK = {
    walk: 'campus',
    orbit: 'campus',
    game: 'adventure',
    menu: 'adventure',
    paused: 'adventure',
    over: 'adventure',
    upgrade: 'adventure',
    win: 'adventure',
    musou: null,
    fpv: 'fpv',
    orient: 'orient',
    parkour: 'parkour',
    tower: 'tower',
    zombie: 'zombie',
    kart: 'kart',
    hide: 'hide',
    cs: 'cs',
    stars: 'stars'
  };

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () { /* stay pending */ });
      }
      return ctx;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch (e) {
      ctx = null;
      return null;
    }

    var compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 24;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.18;
    compressor.connect(ctx.destination);

    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOLUME;
    master.connect(compressor);

    // Pooled noise buffer: 2 seconds of white noise, reused by every
    // drum, hat, scratch and wind sound.
    var len = Math.floor(ctx.sampleRate * 2);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = noiseBuffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    return ctx;
  }

  /* ------------------------------------------------------------------ */
  /* Instrument helpers. All take an absolute AudioContext time and the  */
  /* destination bus so crossfading buses keep their scheduled notes.   */
  /* ------------------------------------------------------------------ */

  // Generic oscillator note with a soft attack and exponential decay.
  // opts: { midi|freq, time, dur, type, vol, attack, glideTo (midi),
  //         filterFreq, filterType, detune }
  function tone(out, opts) {
    var t = opts.time;
    var dur = opts.dur || 0.3;
    var osc = ctx.createOscillator();
    osc.type = opts.type || 'triangle';
    osc.frequency.setValueAtTime(
      opts.freq || midiFreq(opts.midi), t);
    if (opts.glideTo != null) {
      osc.frequency.exponentialRampToValueAtTime(
        midiFreq(opts.glideTo), t + dur);
    }
    if (opts.detune) osc.detune.value = opts.detune;

    var gain = ctx.createGain();
    var attack = opts.attack != null ? opts.attack : 0.008;
    var vol = opts.vol != null ? opts.vol : 0.15;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    var head = osc;
    if (opts.filterFreq) {
      var filter = ctx.createBiquadFilter();
      filter.type = opts.filterType || 'lowpass';
      filter.frequency.value = opts.filterFreq;
      osc.connect(filter);
      head = filter;
    }
    head.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // Piano-ish note: triangle fundamental plus a quiet octave partial.
  function piano(out, midi, time, dur, vol) {
    tone(out, { midi: midi, time: time, dur: dur, type: 'triangle', vol: vol });
    tone(out, {
      midi: midi + 12, time: time, dur: dur * 0.55,
      type: 'sine', vol: vol * 0.35
    });
  }

  // Slow string/pad chord: detuned saws through a lowpass, long envelope.
  function pad(out, midis, time, dur, vol, filterFreq) {
    for (var i = 0; i < midis.length; i++) {
      tone(out, {
        midi: midis[i], time: time, dur: dur, type: 'sawtooth',
        vol: vol, attack: Math.min(0.6, dur * 0.3),
        filterFreq: filterFreq || 1100, detune: -6
      });
      tone(out, {
        midi: midis[i], time: time, dur: dur, type: 'sawtooth',
        vol: vol, attack: Math.min(0.6, dur * 0.3),
        filterFreq: filterFreq || 1100, detune: 6
      });
    }
  }

  // Marimba / plucked string: sine body plus a fast-decaying partial.
  function pluck(out, midi, time, vol, dur) {
    tone(out, {
      midi: midi, time: time, dur: dur || 0.42, type: 'sine', vol: vol
    });
    tone(out, {
      midi: midi + 19, time: time, dur: 0.09, type: 'triangle',
      vol: vol * 0.4
    });
  }

  // Pizzicato: very short pluck with a tiny pitch settle.
  function pizz(out, midi, time, vol) {
    tone(out, {
      midi: midi, time: time, dur: 0.16, type: 'triangle', vol: vol,
      attack: 0.003, filterFreq: 2600
    });
    tone(out, {
      midi: midi + 12, time: time, dur: 0.05, type: 'sine', vol: vol * 0.3
    });
  }

  // Brass-ish square note for the kart melody.
  function brass(out, midi, time, dur, vol) {
    tone(out, {
      midi: midi, time: time, dur: dur, type: 'square', vol: vol,
      attack: 0.02, filterFreq: 2200
    });
    tone(out, {
      midi: midi, time: time, dur: dur, type: 'sawtooth', vol: vol * 0.5,
      attack: 0.02, filterFreq: 1400, detune: 4
    });
  }

  function noiseHit(out, time, dur, vol, filterType, filterFreq, q) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    // Random offset so repeated hits do not sound identical.
    var offset = Math.random() * 1.5;
    var filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    filter.Q.value = q || 0.8;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(time, offset, dur + 0.05);
    src.stop(time + dur + 0.05);
  }

  function kick(out, time, vol, startFreq) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    var f = startFreq || 130;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  function snare(out, time, vol) {
    noiseHit(out, time, 0.13, vol, 'bandpass', 1900, 0.7);
    tone(out, {
      freq: 195, time: time, dur: 0.07, type: 'triangle', vol: vol * 0.5
    });
  }

  function hihat(out, time, vol, open) {
    noiseHit(out, time, open ? 0.22 : 0.045, vol, 'highpass', 7500, 0.7);
  }

  // Hand drum: low "dum" (pitch drop) or bright "tek" slap.
  function handDrum(out, time, tek, vol) {
    if (tek) {
      noiseHit(out, time, 0.07, vol, 'bandpass', 3200, 2.5);
      tone(out, {
        freq: 620, time: time, dur: 0.05, type: 'sine', vol: vol * 0.4
      });
    } else {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(165, time);
      osc.frequency.exponentialRampToValueAtTime(82, time + 0.14);
      gain.gain.setValueAtTime(vol, time);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
      osc.connect(gain);
      gain.connect(out);
      osc.start(time);
      osc.stop(time + 0.26);
    }
  }

  function woodblock(out, time, high, vol) {
    tone(out, {
      freq: high ? 1180 : 840, time: time, dur: 0.07, type: 'sine',
      vol: vol, attack: 0.002
    });
    noiseHit(out, time, 0.025, vol * 0.35, 'bandpass', high ? 2400 : 1800, 4);
  }

  // Low double thump: lub-dub.
  function heartbeat(out, time, vol) {
    kick(out, time, vol, 72);
    kick(out, time + 0.24, vol * 0.7, 64);
  }

  // Long filtered-noise wind swell with a wandering bandpass.
  function wind(out, time, dur, vol) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    var filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(320, time);
    filter.frequency.linearRampToValueAtTime(760, time + dur * 0.45);
    filter.frequency.linearRampToValueAtTime(260, time + dur);
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(vol, time + dur * 0.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(time, Math.random());
    src.stop(time + dur + 0.05);
  }

  /* ------------------------------------------------------------------ */
  /* Tracks. step counts are 16th notes unless stepsPerBeat says else.   */
  /* ------------------------------------------------------------------ */

  var TRACKS = {

    /* walk / orbit: slow campus light music. Piano-feel triangle
       arpeggios over a soft string pad, Cmaj7 - Am7 - Fmaj7 - G. */
    campus: {
      bpm: 72,
      stepsPerBeat: 2, // eighth notes
      pattern: function (s, t, out) {
        var chords = [
          { bass: 48, pad: [55, 59, 64], arp: [60, 64, 67, 71] }, // C
          { bass: 45, pad: [52, 55, 60], arp: [57, 60, 64, 67] }, // Am
          { bass: 41, pad: [53, 57, 60], arp: [57, 60, 65, 69] }, // F
          { bass: 43, pad: [55, 59, 62], arp: [59, 62, 67, 71] }  // G
        ];
        var bar = Math.floor(s / 8) % 4;
        var inBar = s % 8;
        var chord = chords[bar];
        var barDur = (60 / 72) * 4;
        if (inBar === 0) {
          pad(out, chord.pad, t, barDur + 0.4, 0.028, 950);
          piano(out, chord.bass, t, 1.6, 0.10);
        }
        if (inBar === 4) piano(out, chord.bass + 7, t, 1.2, 0.06);
        var order = [0, 1, 2, 3, 2, 1, 2, 3];
        piano(out, chord.arp[order[inBar]], t, 0.9, 0.11);
        if (inBar === 6) {
          // Gentle top melody note once per bar.
          piano(out, chord.arp[3] + 12, t, 1.1, 0.05);
        }
      }
    },

    /* game family: bright slime adventure, 132 BPM, Am - F - G - Em,
       square/triangle melody with light drums. */
    adventure: {
      bpm: 132,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var roots = [45, 41, 43, 40]; // A2 F2 G2 E2
        var melody = [
          69, 0, 72, 0, 76, 0, 72, 0, 69, 0, 72, 0, 76, 0, 0, 0,
          77, 0, 76, 0, 72, 0, 69, 0, 65, 0, 69, 0, 72, 0, 0, 0,
          74, 0, 71, 0, 67, 0, 71, 0, 74, 0, 79, 0, 74, 0, 0, 0,
          76, 0, 74, 0, 71, 0, 67, 0, 64, 0, 67, 0, 71, 0, 0, 0
        ];
        var bar = Math.floor(s / 16) % 4;
        var inBar = s % 16;
        var note = melody[s % 64];
        if (note) {
          tone(out, {
            midi: note, time: t, dur: 0.24, type: 'square',
            vol: 0.055, filterFreq: 3200
          });
          tone(out, {
            midi: note, time: t, dur: 0.24, type: 'triangle', vol: 0.09
          });
        }
        if (inBar % 2 === 0) {
          var fifth = (inBar % 8 === 6);
          tone(out, {
            midi: roots[bar] + (fifth ? 7 : 0), time: t, dur: 0.2,
            type: 'triangle', vol: 0.13
          });
        }
        if (inBar === 0 || inBar === 8) kick(out, t, 0.20);
        if (inBar === 4 || inBar === 12) snare(out, t, 0.10);
        if (inBar % 2 === 0) hihat(out, t, inBar % 4 === 2 ? 0.05 : 0.03);
      }
    },

    /* fpv: synthwave. Saw bassline, 16th arpeggio, four-on-the-floor. */
    fpv: {
      bpm: 118,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var chords = [
          { root: 45, arp: [57, 60, 64, 69] }, // Am
          { root: 41, arp: [53, 57, 60, 65] }, // F
          { root: 48, arp: [60, 64, 67, 72] }, // C
          { root: 43, arp: [55, 59, 62, 67] }  // G
        ];
        var bar = Math.floor(s / 16) % 4;
        var inBar = s % 16;
        var chord = chords[bar];
        // Driving octave bassline on every 16th, accents on the beat.
        tone(out, {
          midi: chord.root + (inBar % 2 === 1 ? 12 : 0), time: t,
          dur: 0.11, type: 'sawtooth', vol: inBar % 4 === 0 ? 0.14 : 0.10,
          filterFreq: 900
        });
        var arpNote = chord.arp[[0, 1, 2, 3, 2, 1][s % 6]] + 12;
        tone(out, {
          midi: arpNote, time: t, dur: 0.1, type: 'square',
          vol: 0.035, filterFreq: 3800
        });
        if (inBar % 4 === 0) kick(out, t, 0.30);
        if (inBar === 4 || inBar === 12) snare(out, t, 0.13);
        if (inBar % 4 === 2) hihat(out, t, 0.07, true);
        if (inBar === 0) {
          pad(out, chord.arp, t, (60 / 118) * 4 + 0.3, 0.02, 1600);
        }
      }
    },

    /* orient: light marimba/pluck pentatonic melody plus hand drum. */
    orient: {
      bpm: 96,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        // C major pentatonic, two bars, sparse and bouncy.
        var melody = [
          72, 0, 0, 76, 0, 0, 79, 0, 76, 0, 72, 0, 0, 0, 74, 0,
          76, 0, 0, 79, 0, 0, 81, 0, 79, 0, 76, 0, 74, 0, 72, 0
        ];
        var inBar = s % 16;
        var note = melody[s % 32];
        if (note) pluck(out, note, t, 0.16, 0.5);
        if (s % 32 === 0) pluck(out, 48, t, 0.12, 0.8);
        if (s % 32 === 16) pluck(out, 43, t, 0.12, 0.8);
        // Dum - tek - dum dum - tek hand-drum cycle.
        if (inBar === 0 || inBar === 6 || inBar === 8) {
          handDrum(out, t, false, 0.20);
        }
        if (inBar === 4 || inBar === 12 || inBar === 14) {
          handDrum(out, t, true, 0.11);
        }
        if (inBar % 4 === 2) hihat(out, t, 0.018);
      }
    },

    /* parkour: funk. Syncopated bass, busy hihat, short chord stabs. */
    parkour: {
      bpm: 104,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var inBar = s % 16;
        var bar = Math.floor(s / 16) % 2;
        // Em7 groove; second bar walks up for momentum.
        var bassLine = bar === 0
          ? { 0: 40, 3: 40, 6: 43, 10: 40, 12: 47, 14: 45 }
          : { 0: 40, 3: 43, 6: 45, 10: 47, 12: 50, 14: 47 };
        if (bassLine[inBar] != null) {
          tone(out, {
            midi: bassLine[inBar], time: t, dur: 0.16, type: 'triangle',
            vol: 0.20
          });
          tone(out, {
            midi: bassLine[inBar], time: t, dur: 0.1, type: 'sawtooth',
            vol: 0.05, filterFreq: 700
          });
        }
        hihat(out, t, inBar % 4 === 0 ? 0.055 : 0.032, inBar === 14);
        if (inBar === 0 || inBar === 7 || inBar === 10) kick(out, t, 0.26);
        if (inBar === 4 || inBar === 12) snare(out, t, 0.14);
        if (inBar === 15) snare(out, t, 0.05); // ghost note
        // Short muted chord stabs and guitar-style scratch.
        if (inBar === 7 || inBar === 15) {
          var stab = bar === 0 ? [52, 55, 59] : [54, 57, 61];
          for (var i = 0; i < stab.length; i++) {
            tone(out, {
              midi: stab[i] + 12, time: t, dur: 0.09, type: 'sawtooth',
              vol: 0.045, filterFreq: 2400
            });
          }
          noiseHit(out, t, 0.05, 0.03, 'bandpass', 4200, 1.2);
        }
      }
    },

    /* tower: tense string ostinato over a low heartbeat drum.
       Dm - Dm - Bb - A, 16th-note repeated figure. */
    tower: {
      bpm: 92,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var chords = [
          { root: 38, notes: [50, 53, 57] }, // Dm
          { root: 38, notes: [50, 53, 57] }, // Dm
          { root: 34, notes: [46, 50, 53] }, // Bb
          { root: 33, notes: [49, 52, 57] }  // A
        ];
        var bar = Math.floor(s / 16) % 4;
        var inBar = s % 16;
        var chord = chords[bar];
        var figure = [0, 0, 1, 0, 0, 2, 1, 0, 0, 0, 1, 0, 2, 1, 0, 1];
        tone(out, {
          midi: chord.notes[figure[inBar]], time: t, dur: 0.14,
          type: 'sawtooth', vol: inBar % 4 === 0 ? 0.085 : 0.06,
          filterFreq: 1700, attack: 0.004
        });
        if (inBar === 0) {
          tone(out, {
            midi: chord.root, time: t, dur: 1.8, type: 'triangle',
            vol: 0.16, attack: 0.05
          });
          heartbeat(out, t, 0.30);
        }
        if (inBar === 8) heartbeat(out, t, 0.22);
        if (s % 64 === 48) {
          // Slow dissonant swell into the dominant bar.
          pad(out, [57, 61, 64], t, 2.6, 0.022, 900);
        }
      }
    },

    /* zombie: horror ambience, no melody. Low dissonant drone,
       sliding string glissandi, occasional heartbeat and wind.
       One step is a whole beat at 50 BPM, so events feel sparse. */
    zombie: {
      bpm: 50,
      stepsPerBeat: 1,
      pattern: function (s, t, out) {
        var pos = s % 32;
        if (pos === 0 || pos === 16) {
          // Minor-second drone pair, very low and slow to swell.
          tone(out, {
            midi: 36, time: t, dur: 20, type: 'sawtooth', vol: 0.075,
            attack: 3.5, filterFreq: 320
          });
          tone(out, {
            midi: 37, time: t, dur: 20, type: 'sawtooth', vol: 0.05,
            attack: 4.5, filterFreq: 300, detune: 8
          });
          tone(out, {
            midi: 24, time: t, dur: 20, type: 'sine', vol: 0.10,
            attack: 3
          });
        }
        if (pos === 5 || pos === 21) {
          // String glissando creeping upward, then a falling answer.
          tone(out, {
            midi: 62, glideTo: 68, time: t, dur: 3.2, type: 'sawtooth',
            vol: 0.035, attack: 0.8, filterFreq: 1500
          });
          tone(out, {
            midi: 63, glideTo: 58, time: t + 1.6, dur: 2.8,
            type: 'sawtooth', vol: 0.028, attack: 0.8, filterFreq: 1300
          });
        }
        if (pos === 13) {
          tone(out, {
            midi: 74, glideTo: 69, time: t, dur: 2.4, type: 'sawtooth',
            vol: 0.025, attack: 0.6, filterFreq: 1800
          });
        }
        if (pos === 3 || pos === 18) wind(out, t, 5.5, 0.045);
        if (pos === 8 || pos === 26) heartbeat(out, t, 0.26);
        if (pos === 11 || pos === 29) {
          // Distant metallic creak: narrow bandpass noise blip.
          noiseHit(out, t, 0.7, 0.02, 'bandpass', 2400, 18);
        }
      }
    },

    /* kart: cheerful race music. Jumping major melody on brass-like
       square waves, oompah bass, C - G - Am - F at 152 BPM. */
    kart: {
      bpm: 152,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var chords = [
          { root: 48, fifth: 55 }, // C
          { root: 43, fifth: 50 }, // G
          { root: 45, fifth: 52 }, // Am
          { root: 41, fifth: 48 }  // F
        ];
        var melody = [
          72, 0, 76, 0, 79, 0, 84, 0, 79, 0, 76, 0, 79, 0, 0, 0,
          74, 0, 79, 0, 83, 0, 79, 0, 74, 0, 71, 0, 74, 0, 0, 0,
          76, 0, 81, 0, 84, 0, 81, 0, 76, 0, 72, 0, 76, 0, 0, 0,
          77, 0, 81, 0, 84, 0, 81, 0, 79, 0, 76, 0, 72, 0, 0, 0
        ];
        var bar = Math.floor(s / 16) % 4;
        var inBar = s % 16;
        var note = melody[s % 64];
        if (note) brass(out, note, t, 0.19, 0.06);
        if (inBar % 4 === 0) {
          tone(out, {
            midi: chords[bar].root, time: t, dur: 0.18, type: 'triangle',
            vol: 0.17
          });
        }
        if (inBar % 4 === 2) {
          tone(out, {
            midi: chords[bar].fifth, time: t, dur: 0.14, type: 'triangle',
            vol: 0.12
          });
        }
        if (inBar === 0 || inBar === 8) kick(out, t, 0.26);
        if (inBar === 4 || inBar === 12) snare(out, t, 0.13);
        if (inBar % 2 === 0) hihat(out, t, 0.04);
        if (inBar === 14) hihat(out, t, 0.05, true);
      }
    },

    /* hide: playful hide-and-seek. Tiptoe pizzicato with woodblock
       answers, deliberately sparse so footsteps stay audible. */
    hide: {
      bpm: 112,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var pos = s % 32;
        var pizzLine = {
          0: 60, 4: 64, 8: 67, 12: 64,
          16: 65, 20: 69, 24: 67, 28: 64
        };
        if (pizzLine[pos] != null) pizz(out, pizzLine[pos], t, 0.15);
        if (pos === 14 || pos === 30) pizz(out, 71, t, 0.10);
        if (pos === 0) pizz(out, 48, t, 0.13);
        if (pos === 16) pizz(out, 45, t, 0.13);
        // Woodblock "knock knock" replies on the offbeats.
        if (pos === 6 || pos === 22) woodblock(out, t, true, 0.10);
        if (pos === 7 || pos === 23) woodblock(out, t, false, 0.08);
        if (pos === 26) woodblock(out, t, true, 0.07);
      }
    },

    /* cs (paintball): bright sporty groove. Major-key bass bounce,
       light backbeat and a cheerful sparse piano note per bar. */
    cs: {
      bpm: 112,
      stepsPerBeat: 4,
      pattern: function (s, t, out) {
        var bar = Math.floor(s / 16) % 4;
        var inBar = s % 16;
        var roots = [43, 48, 45, 41]; // G2 C3 A2 F2
        if (inBar % 2 === 0) {
          tone(out, {
            midi: roots[bar], time: t, dur: 0.22, type: 'sine',
            vol: inBar % 8 === 0 ? 0.24 : 0.17, attack: 0.004
          });
          tone(out, {
            midi: roots[bar] + 12, time: t, dur: 0.12, type: 'triangle',
            vol: 0.05
          });
        }
        if (inBar === 0 || inBar === 10) kick(out, t, 0.24, 100);
        // Sporty backbeat plus light offbeat pops.
        if (inBar === 4 || inBar === 12) snare(out, t, 0.15);
        if (inBar === 3 || inBar === 11 || inBar === 15) {
          snare(out, t, 0.045);
        }
        if (inBar % 4 === 2) hihat(out, t, 0.025);
        // One cheerful piano note per bar, high and quiet.
        var sparse = [79, 0, 76, 72];
        if (inBar === 8 && sparse[bar]) {
          piano(out, sparse[bar], t, 1.4, 0.07);
        }
        if (bar === 3 && inBar === 14) piano(out, 62, t, 1.2, 0.06);
      }
    },
    /* stars: calm night sky. Slow piano arpeggio over soft pads,
       sparse high sparkle notes like twinkling stars. */
    stars: {
      bpm: 56,
      stepsPerBeat: 2,
      pattern: function (s, t, out) {
        var chords = [[48,55,64],[45,52,60],[41,48,57],[43,50,59]];
        var bar = Math.floor(s / 8) % 4;
        var inBar = s % 8;
        if (inBar === 0) pad(out, chords[bar], t, 7.5, 0.028, 900);
        var arp = [72, 76, 79, 76, 74, 79, 81, 79];
        if (inBar % 2 === 0) piano(out, arp[inBar] + (bar === 1 ? -3 : bar === 2 ? -5 : 0), t, 2.2, 0.045);
        if (s % 16 === 11) piano(out, 88, t, 1.6, 0.03);
        if (s % 32 === 23) piano(out, 91, t, 1.8, 0.026);
      }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Scheduler and mode switching                                        */
  /* ------------------------------------------------------------------ */

  function stepDuration(track) {
    return 60 / track.bpm / track.stepsPerBeat;
  }

  function scheduleAhead() {
    if (!ctx || !activeTrack || !bus) return;
    var track = TRACKS[activeTrack];
    var dur = stepDuration(track);
    // If the tab slept, do not burst-schedule a backlog of steps.
    if (nextStepTime < ctx.currentTime - 0.1) {
      nextStepTime = ctx.currentTime + 0.05;
    }
    while (nextStepTime < ctx.currentTime + LOOKAHEAD_SECONDS) {
      track.pattern(step, nextStepTime, bus);
      step += 1;
      nextStepTime += dur;
    }
  }

  function fadeOutBus(oldBus) {
    if (!oldBus || !ctx) return;
    var now = ctx.currentTime;
    oldBus.gain.cancelScheduledValues(now);
    oldBus.gain.setValueAtTime(oldBus.gain.value, now);
    oldBus.gain.linearRampToValueAtTime(0.0001, now + FADE_SECONDS);
    window.setTimeout(function () {
      try { oldBus.disconnect(); } catch (e) { /* already gone */ }
    }, (FADE_SECONDS + 0.25) * 1000);
  }

  // Start (or crossfade to) a canonical track; null means silence.
  function startTrack(trackKey) {
    if (!ctx) return; // pending until the first gesture
    if (trackKey === activeTrack && (trackKey === null || bus)) {
      return; // same track already playing (e.g. game -> paused)
    }
    fadeOutBus(bus);
    bus = null;
    activeTrack = trackKey;
    step = 0;

    if (!trackKey) {
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
      return;
    }

    bus = ctx.createGain();
    var now = ctx.currentTime;
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.linearRampToValueAtTime(1, now + FADE_SECONDS);
    bus.connect(master);

    nextStepTime = now + 0.06;
    scheduleAhead();
    if (!timer) timer = window.setInterval(scheduleAhead, TICK_MS);
  }

  function onGesture() {
    var hadContext = !!ctx;
    if (!ensureContext()) return;
    if (!hadContext && requestedMode != null) {
      // First gesture: start whatever mode was requested while pending.
      var trackKey = MODE_TO_TRACK[requestedMode];
      startTrack(trackKey === undefined ? null : trackKey);
    } else if (ctx.state === 'suspended') {
      var p = ctx.resume();
      if (p && p.catch) p.catch(function () { /* ignore */ });
    }
  }

  window.addEventListener('pointerdown', onGesture, { passive: true });
  window.addEventListener('keydown', onGesture);

  /* ------------------------------------------------------------------ */
  /* Public interface                                                    */
  /* ------------------------------------------------------------------ */

  window.ModeMusic = {
    setMode: function (mode) {
      requestedMode = mode;
      if (!ctx) return; // remembered as pending; gesture starts it
      if (ctx.state === 'suspended') {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () { /* ignore */ });
      }
      var trackKey = MODE_TO_TRACK[mode];
      // Unknown modes fade to silence rather than throwing, so a new
      // game mode can never break the music layer.
      startTrack(trackKey === undefined ? null : trackKey);
    },

    setMuted: function (value) {
      muted = !!value;
      if (!ctx || !master) return; // applied when the context is created
      var now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(
        muted ? 0 : MASTER_VOLUME, now + 0.15);
    },

    get current() {
      return requestedMode;
    },

    debug: {
      state: function () {
        var track = activeTrack ? TRACKS[activeTrack] : null;
        return {
          mode: requestedMode,
          track: activeTrack,
          pending: !ctx && requestedMode != null,
          muted: muted,
          hasContext: !!ctx,
          contextState: ctx ? ctx.state : null,
          playing: !!timer && !!bus,
          bpm: track ? track.bpm : null,
          step: step,
          masterVolume: MASTER_VOLUME
        };
      }
    }
  };
})();
