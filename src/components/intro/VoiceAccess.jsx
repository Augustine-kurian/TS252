import { useRef, useState } from 'react';
import { track } from '../../lib/track.js';
import { matchPhrase } from './matchPhrase.js';
import styles from './Intro.module.css';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default function VoiceAccess({ settings, onEnter }) {
  const [msg, setMsg] = useState(''), [attempts, setAttempts] = useState(0), [listening, setListening] = useState(false), [granted, setGranted] = useState(false);
  const audio = useRef(null);
  const spent = attempts >= settings.max_attempts;

  function listen() {
    if (settings.reference_audio) { audio.current.currentTime = 0; audio.current.play().catch(() => setMsg('Could not play the recording.')); return; }
    const voice = window.speechSynthesis?.getVoices().find((v) => v.lang.startsWith('ml'));
    if (!voice) { setMsg('A recording of the phrase has not been added yet. Read it above.'); return; }
    const u = new SpeechSynthesisUtterance(settings.malayalam || settings.phrase); u.voice = voice; u.lang = voice.lang;
    speechSynthesis.speak(u);
  }
  function succeed() { track('voice_success'); setGranted(true); setMsg(''); setTimeout(onEnter, 1600); }
  function speak() {
    if (!Recognition) { setMsg('This browser cannot listen. Use “Enter another way”.'); return; }
    const r = new Recognition(); r.lang = 'ml-IN'; r.maxAlternatives = 5; r.interimResults = false;
    let answered = false;
    setListening(true); setMsg('Listening…'); track('voice_started');
    const miss = (text) => { setAttempts((n) => n + 1); setMsg(text); };
    r.onresult = (e) => { answered = true; const heard = Array.from(e.results[0]).map((a) => a.transcript); if (matchPhrase(heard, [settings.phrase, settings.malayalam])) succeed(); else miss('Not quite. Try again, or enter another way.'); };
    r.onerror = (e) => { answered = true; if (['not-allowed', 'service-not-allowed'].includes(e.error)) setMsg('Microphone access was declined. Use “Enter another way”.'); else miss('We could not hear that. Try again, or enter another way.'); };
    r.onend = () => { setListening(false); if (!answered) miss('We did not hear anything.'); };
    try { r.start(); } catch { setListening(false); setMsg('Listening is unavailable. Use “Enter another way”.'); }
  }

  return (
    <main className={styles.voice}>
      <span className="brand">TS252<i>.</i></span>
      <h1>Some doors open with a whisper.</h1>
      {granted ? <p className={styles.response} role="status">{settings.response}</p> : <>
        <p className={styles.phrase}>“{settings.phrase}”</p>
        {settings.malayalam && <p lang="ml" className={styles.ml}>{settings.malayalam}</p>}
        <p className={styles.tr}>{settings.translation}</p>
        {settings.reference_audio && <audio ref={audio} src={settings.reference_audio} preload="auto" />}
        <div className={styles.actions}>
          <button type="button" className="btn btn--ghost" onClick={listen}>Hear the phrase</button>
          <button type="button" className="btn btn--red" onClick={speak} disabled={listening || spent}>{listening ? 'Listening…' : 'Say it'}</button>
          {(settings.alternative || spent || !Recognition) && <button type="button" className={styles.alt} onClick={() => { track('alt_entry'); onEnter(); }}>Enter another way</button>}
        </div>
        <p className={styles.msg} role="status">{msg}</p>
        <p className={styles.privacy}>Speaking is optional. Your browser may send the audio to its speech service; TS252 does not record it.</p>
      </>}
    </main>
  );
}
